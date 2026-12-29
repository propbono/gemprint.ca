import {
  paymentMethodLabelForProvider,
  sendPaymentReceipt,
} from "@/lib/emails";
import { roundMoney } from "@/lib/money";
import {
  hasRealWaveInvoice,
  recordWavePaymentForOrder,
} from "@/lib/wave/service";
import type { Order } from "@/payload-types";
import { type Payload, getPayload } from "payload";
import config from "../../../payload.config";
import { PAID_FROM_PAYMENT_STATUSES, claimOrderPaid } from "./claim-order-paid";

/**
 * The single "order paid" convergence point.
 *
 * Stripe's `checkout.session.completed`, PayPal's
 * `PAYMENT.CAPTURE.COMPLETED`, and the operator's manual "e-transfer received"
 * confirm all reduce to this one operation, which the webhook router and the
 * manual-confirm path call alike.
 *
 * - Idempotent: an order in a terminal payment state (`paid`, `refunded`,
 *   `failed`) is a no-op that returns the order unchanged — a stale or
 *   replayed paid event never resurrects a refunded/failed order.
 * - Atomic: the unpaid/pending -> paid transition is a single conditional
 *   UPDATE
 *   (`claim-order-paid.ts`), so two concurrent paid webhooks cannot both win
 *   it; only the winner sends the receipt and records the Wave payment. The
 *   `job_status` `quote -> paid` promotion is inlined in that same write as a
 *   `CASE` — it only ever applies that one legal forward move, and a non-quote
 *   status is left untouched.
 * - Does NOT set `invoiceStatus` directly — Wave owns that axis; the
 *   best-effort Wave payment mirror may refresh it from Wave's value.
 * - Never logs secrets or card data (there is none by construction).
 */

export type MarkOrderPaidInput = {
  provider: string;
  reference: string;
  gross?: number;
  fee?: number;
  /** Provider-reported currency; reconciled against the order's (CAD-only). */
  currency?: string;
  paidAt?: Date | string;
  /** Escape hatch for migrations/seeds: suppress the customer receipt. */
  skipOrderEmails?: boolean;
};

export type MarkOrderPaidResult =
  | { ok: true; order: Order; alreadyPaid: boolean }
  | { ok: false; error: string };

export async function markOrderPaid(
  orderId: number | string,
  input: MarkOrderPaidInput
): Promise<MarkOrderPaidResult> {
  const payload = await getPayload({ config });

  const existing = await payload
    .findByID({
      collection: "orders",
      id: orderId,
      depth: 0,
      overrideAccess: true,
      disableErrors: true,
    })
    .catch(() => null);

  if (!existing) {
    return { ok: false, error: "order not found" };
  }

  // Idempotency short-circuit BEFORE amount/currency reconciliation: once the
  // order is in a terminal payment state (`paid`, `refunded`, `failed`), a
  // replayed or stale paid event must be a no-op 200 — no state change, no
  // receipt, no Wave payment — not a 500 retry loop. `refunded`/`failed` are
  // terminal non-payable: an operator already resolved the payment, so a paid
  // event must not resurrect the order.
  if (isTerminalPaymentStatus(existing)) {
    return { ok: true, order: existing, alreadyPaid: true };
  }

  const currencyError = reconcileCurrencyError(input.currency);
  if (currencyError) {
    return { ok: false, error: currencyError };
  }

  const reconciliationError = reconcileGrossError(existing, input.gross);
  if (reconciliationError) {
    return { ok: false, error: reconciliationError };
  }

  const paidAt = input.paidAt ? new Date(input.paidAt) : new Date();

  try {
    // Atomic claim: a single conditional UPDATE that flips `payment_status`
    // unpaid/pending -> paid. Exactly one concurrent caller wins it; every
    // other caller falls through to the already-paid no-op below with no side
    // effects. The `job_status` promotion (`quote` -> `paid`) is inlined in
    // the same write so the real transition stays a single persistence event.
    const claim = await claimOrderPaid(payload, {
      orderId,
      provider: input.provider,
      reference: input.reference,
      gross: input.gross,
      fee: input.fee,
      paidAtIso: paidAt.toISOString(),
    });

    if (!claim.claimed) {
      // A concurrent caller already moved this order to paid. Return the
      // persisted (paid) row and do nothing — no receipt, no Wave payment.
      const current = await reloadOrder(payload, orderId);
      return current
        ? { ok: true, order: current, alreadyPaid: true }
        : { ok: false, error: "order not found" };
    }

    // Winner: re-read the persisted (now paid) document for the side effects.
    const updated = await reloadOrder(payload, orderId);
    if (!updated) {
      return { ok: false, error: "failed to read updated order" };
    }

    // Best-effort: mirror the payment onto the order's Wave invoice (when it
    // has one). The order's own paid status is already committed and is never
    // rolled back by a Wave failure — the operator can retry via the admin's
    // "Record payment on Wave" action.
    await recordWavePaymentIfInvoiced(payload, updated, orderId);

    // Customer receipt: ONLY on this real unpaid -> paid transition (the
    // alreadyPaid early return above and the lost-claim path never reach
    // here, so webhook replays, double-confirms, and concurrent losers never
    // send a second receipt). Advisory — the notifier never throws and its
    // own timeout bounds a Resend outage.
    if (!input.skipOrderEmails) {
      try {
        await sendPaymentReceipt(payload, updated, {
          methodLabel: paymentMethodLabelForProvider(input.provider),
        });
      } catch {
        // Advisory only — the paid status is already committed.
      }
    }

    return { ok: true, order: updated, alreadyPaid: false };
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof Error ? error.message : "failed to mark order paid",
    };
  }
}

async function reloadOrder(
  payload: Payload,
  orderId: number | string
): Promise<Order | null> {
  return payload
    .findByID({
      collection: "orders",
      id: orderId,
      depth: 0,
      overrideAccess: true,
      disableErrors: true,
    })
    .catch(() => null);
}

/**
 * Whether an order can no longer legally move to `paid`.
 *
 * `refunded` and `failed` are terminal non-payable states an operator already
 * resolved, and `paid` is terminal in the other direction. The only legal
 * pre-paid states are the `PAID_FROM_PAYMENT_STATUSES` allow-list, which the
 * atomic claim in `claim-order-paid.ts` enforces in its SQL predicate.
 */
function isTerminalPaymentStatus(order: Order): boolean {
  return !PAID_FROM_PAYMENT_STATUSES.includes(order.paymentStatus);
}

/** Every Gemprint order is quoted and charged in Canadian dollars. */
const ORDER_CURRENCY = "cad";

/**
 * Return an operator-visible reconciliation error when the provider reports a
 * non-CAD currency, or `null` when the currency (when provided) matches.
 */
function reconcileCurrencyError(currency?: string): string | null {
  if (currency == null || currency.trim() === "") return null;
  if (currency.trim().toLowerCase() !== ORDER_CURRENCY) {
    return "payment currency does not match order currency";
  }
  return null;
}

/**
 * Return an operator-visible reconciliation error, or `null` when the gross
 * amount (when provided) matches the order total.
 */
function reconcileGrossError(order: Order, gross?: number): string | null {
  if (gross == null || !Number.isFinite(gross)) return null;
  const expectedTotal = order.totals?.total;
  if (typeof expectedTotal !== "number" || !Number.isFinite(expectedTotal)) {
    return "order total is missing; cannot reconcile payment";
  }
  if (roundMoney(gross) !== roundMoney(expectedTotal)) {
    return "payment amount does not match order total";
  }
  return null;
}

/**
 * Mirror the just-confirmed payment onto the order's Wave invoice (when it
 * has one), logging — never throwing — on failure so the paid status stays.
 */
async function recordWavePaymentIfInvoiced(
  payload: { logger?: { warn?: (message: string) => void } },
  updated: Order,
  orderId: number | string
): Promise<void> {
  if (!hasRealWaveInvoice(updated)) return;
  const waveResult = await recordWavePaymentForOrder(orderId);
  if (!waveResult.ok) {
    payload.logger?.warn?.(
      `[orders] could not record Wave payment for ${updated.orderNumber ?? orderId}: ${waveResult.error}`
    );
  }
}
