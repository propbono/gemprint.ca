/**
 * The shared conditional "record this order as pending" write every provider
 * uses at the end of `start()`.
 *
 * `start()` records the rail on the order (`paymentProvider`,
 * `paymentStatus: "pending"`, and for the automatic rails the provider's
 * `paymentReference`) before it returns instructions or a redirect URL. That
 * write must NEVER regress an order that has meanwhile been confirmed paid,
 * refunded or failed — a Stripe/PayPal webhook, or the operator's "confirm
 * payment received", can land between `startPayment`'s read of the order and
 * this write, and an unconditional `update` would then rewrite a
 * paid/refunded/failed order back to `pending` (and replace its paid
 * `paymentReference`).
 *
 * A read-then-write check cannot close that race, so the write is a single
 * conditional SQL statement (compare-and-set):
 *
 *   UPDATE "orders"
 *      SET "payment_provider" = $2,
 *          "payment_status" = 'pending',
 *          "payment_reference" = COALESCE($3, "payment_reference"),
 *          "updated_at" = now()
 *    WHERE "id" = $1
 *      AND "payment_status" IN ('unpaid', 'pending')
 *   RETURNING "id"
 *
 * Postgres evaluates the WHERE predicate and applies the row update atomically,
 * so exactly one of two things happens:
 *
 * - the order was still `unpaid` or `pending` → it becomes `pending` on this
 *   rail and the claim returns `true`;
 * - the order was already `paid`, `refunded` or `failed` → no row matches, no
 *   column is written (a paid reference is never clobbered) and the claim
 *   returns `false`, which the provider turns into its existing generic start
 *   error.
 *
 * The statement runs on the Postgres pool behind Payload's postgres adapter
 * (the same pool the pending-upload quota uses) because Payload's local-API
 * bulk `update({ where })` is a SELECT-ids-then-update-each-row loop, not an
 * atomic compare-and-set. Only the payment columns are touched, so no order
 * hook (`preserveReadOnlyOrderFields`, `recalculateOrderItems`,
 * `enforceJobStatusLifecycle`, status emails) is bypassed in a way that
 * matters — none of them own these fields.
 */

import { type Payload, getPayload } from "payload";
import config from "../../../../payload.config";

/**
 * The payment statuses a pending write may move FROM. `paid`, `refunded` and
 * `failed` are deliberately excluded.
 */
export const PENDING_CLAIMABLE_STATUSES = ["unpaid", "pending"] as const;

/**
 * The single conditional statement: set the rail to pending ONLY while the
 * order is still unpaid/pending. `$3` omitted (Interac) leaves any existing
 * reference untouched.
 */
export const CLAIM_PENDING_SQL = `UPDATE "orders"
   SET "payment_provider" = $2,
       "payment_status" = 'pending',
       "payment_reference" = COALESCE($3, "payment_reference"),
       "updated_at" = now()
 WHERE "id" = $1
   AND "payment_status" IN ('unpaid', 'pending')
RETURNING "id"`;

export type PendingPaymentClaim = {
  orderId: number | string;
  providerId: string;
  /** The provider's session/order reference; omitted for the manual Interac rail. */
  paymentReference?: string;
};

/**
 * The outcome of a pending claim:
 * - `claimed` — the order was unpaid/pending and is now pending on this rail.
 * - `rejected` — the conditional write matched no row: the order is already
 *   paid/refunded/failed (or gone), so nothing was written.
 * - `failed` — the write could not be attempted (database/pool error).
 */
export type PendingClaimOutcome = "claimed" | "rejected" | "failed";

type QueryResult = {
  rowCount?: number | null;
  rows?: unknown[];
};

/** The minimal Postgres-client surface the conditional write needs. */
export type PendingWriteClient = {
  query(text: string, values?: unknown[]): Promise<QueryResult>;
  release(): void;
};

/** The minimal Postgres-pool surface the conditional write needs. */
export type PendingWritePool = {
  connect(): Promise<PendingWriteClient>;
};

/** The Postgres pool behind Payload's postgres adapter, or `null` when absent. */
export function pendingWritePoolFrom(
  payload: Payload
): PendingWritePool | null {
  const db = payload?.db as unknown as
    | { pool?: PendingWritePool }
    | null
    | undefined;
  const pool = db?.pool;
  return pool && typeof pool.connect === "function" ? pool : null;
}

/**
 * Run the conditional pending write on `pool`. Resolves `true` only when the
 * order was still unpaid/pending and the row was actually updated. Throws on a
 * database error so the caller can tell a lost claim from a failed write.
 */
export async function claimPendingPaymentWithPool(
  pool: PendingWritePool,
  claim: PendingPaymentClaim
): Promise<boolean> {
  const client = await pool.connect();
  try {
    const result = await client.query(CLAIM_PENDING_SQL, [
      claim.orderId,
      claim.providerId,
      claim.paymentReference ?? null,
    ]);
    const updatedRows = result?.rowCount ?? result?.rows?.length ?? 0;
    return updatedRows > 0;
  } finally {
    client.release();
  }
}

/**
 * Claim `claim.orderId` as pending on `claim.providerId` through the Postgres
 * pool behind `payload`. Throws when the adapter exposes no pool.
 */
export async function claimPendingPayment(
  payload: Payload,
  claim: PendingPaymentClaim
): Promise<boolean> {
  const pool = pendingWritePoolFrom(payload);
  if (!pool) {
    throw new Error(
      "conditional pending payment write requires a Postgres pool"
    );
  }
  return claimPendingPaymentWithPool(pool, claim);
}

/**
 * Provider entry point: resolve Payload, run the conditional pending write and
 * report the three outcomes without ever throwing, so a provider can decide
 * whether the claim was lost to a paid/refunded/failed order (`rejected`) or
 * simply failed (`failed`).
 */
export async function claimPendingOrder(
  claim: PendingPaymentClaim
): Promise<PendingClaimOutcome> {
  try {
    const payload = await getPayload({ config });
    const claimed = await claimPendingPayment(payload, claim);
    return claimed ? "claimed" : "rejected";
  } catch {
    return "failed";
  }
}
