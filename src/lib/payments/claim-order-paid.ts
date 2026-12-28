import type { Payload } from "payload";

/**
 * The atomic pre-paid -> paid claim for an order.
 *
 * Two paid webhooks for the same order can otherwise both read the order as
 * unpaid (`findByID`), both pass the pre-check, and both send the receipt and
 * record the Wave payment. The fix is to make the transition itself the
 * synchronization point: a single conditional `UPDATE ... WHERE
 * payment_status IN ('unpaid', 'pending')` matches only while the row is
 * still in a legal pre-paid state, so exactly one concurrent caller wins.
 * `refunded` and `failed` are terminal non-payable states an operator already
 * resolved, and `paid` is terminal in the other direction; a paid event for
 * any of them matches zero rows and is a harmless no-op. A caller that arrives
 * after the winner matches zero rows and must treat the order as already paid.
 */

/**
 * Payment statuses an order may legally transition to `paid` from.
 *
 * `refunded` and `failed` are terminal non-payable states an operator already
 * resolved, and `paid` is terminal in the other direction. The paid-marking
 * pre-check (`mark-order-paid.ts`) and this atomic claim both enforce this
 * allow-list so a stale or replayed paid event is a harmless no-op.
 */
export const PAID_FROM_PAYMENT_STATUSES: readonly string[] = [
  "unpaid",
  "pending",
];

export type ClaimOrderPaidInput = {
  orderId: number | string;
  provider: string;
  reference: string;
  gross?: number;
  fee?: number;
  paidAtIso: string;
};

export type ClaimOrderPaidResult = { claimed: true } | { claimed: false };

type AdvisoryPoolClient = {
  query(
    queryText: string,
    values?: unknown[]
  ): Promise<{ rows: Record<string, unknown>[] }>;
  release(): void;
};

type AdvisoryPool = {
  connect(): Promise<AdvisoryPoolClient>;
};

function poolFrom(payload: Payload): AdvisoryPool | null {
  const db = payload.db as unknown as { pool?: AdvisoryPool } | undefined;
  const pool = db?.pool;
  return pool && typeof pool.connect === "function" ? pool : null;
}

/**
 * Claim the order's unpaid/pending -> paid transition with a single
 * conditional write.
 *
 * The `job_status` promotion (`quote` -> `paid`) is inlined as a `CASE` so it
 * only ever applies the one legal forward move the call site makes; a
 * non-quote status is left untouched, exactly like the previous
 * `existing.jobStatus === "quote" ? "paid" : {}` spread.
 */
export async function claimOrderPaid(
  payload: Payload,
  input: ClaimOrderPaidInput
): Promise<ClaimOrderPaidResult> {
  const pool = poolFrom(payload);
  if (!pool) {
    throw new Error(
      "database pool unavailable; cannot atomically mark order paid"
    );
  }

  const client = await pool.connect();
  try {
    const fromStates = PAID_FROM_PAYMENT_STATUSES.map(
      (status) => `'${status}'`
    ).join(", ");
    const result = await client.query(
      `UPDATE "orders"
         SET "payment_provider" = $1,
             "payment_status" = 'paid',
             "payment_reference" = $2,
             "payment_gross" = COALESCE($3, "payment_gross"),
             "payment_fee" = COALESCE($4, "payment_fee"),
             "paid_at" = $5,
             "job_status" = CASE
               WHEN "job_status" = 'quote' THEN 'paid'
               ELSE "job_status"
             END,
             "updated_at" = now()
       WHERE "id" = $6
         AND "payment_status" IN (${fromStates})
       RETURNING "id"`,
      [
        input.provider,
        input.reference,
        input.gross ?? null,
        input.fee ?? null,
        input.paidAtIso,
        input.orderId,
      ]
    );

    return result.rows.length > 0 ? { claimed: true } : { claimed: false };
  } finally {
    client.release();
  }
}
