import { roundMoney } from "@/lib/money";
import {
  paymentMethodLabelForProvider,
  sendPaymentReceipt,
} from "@/lib/emails";
import { recordWavePaymentForOrder } from "@/lib/wave/service";
import type { Order } from "@/payload-types";
import { getPayload } from "payload";
import config from "../../../payload.config";

/**
 * The single "order paid" convergence point.
 *
 * Stripe's `checkout.session.completed`, PayPal's
 * `PAYMENT.CAPTURE.COMPLETED`, and the operator's manual "e-transfer received"
 * confirm all reduce to this one operation, which the webhook router and the
 * manual-confirm path call alike.
 *
 * - Idempotent: an already-paid order is a no-op that returns the order.
 * - Advances `jobStatus` `quote -> paid` through the normal Payload update, so
 *   the `enforceJobStatusLifecycle` beforeChange hook still runs and anything
 *   that would bypass the lifecycle is rejected.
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
  // order is paid, a replayed or older event (whose amount may no longer
  // reconcile after an edit) must be a no-op 200, not a 500 retry loop.
  if (isAlreadyPaid(existing)) {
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
    const updated = await payload.update({
      collection: "orders",
      id: orderId,
      overrideAccess: true,
      data: {
        ...(existing.jobStatus === "quote"
          ? { jobStatus: "paid" as const }
          : {}),
        paymentProvider: input.provider,
        paymentStatus: "paid",
        paymentReference: input.reference,
        paymentGross: input.gross,
        paymentFee: input.fee,
        paidAt: paidAt.toISOString(),
      },
    });

    // Best-effort: mirror the payment onto the order's Wave invoice (when it
    // has one). The order's own paid status is already committed and is never
    // rolled back by a Wave failure — the operator can retry via the admin's
    // "Record payment on Wave" action.
    await recordWavePaymentIfInvoiced(payload, updated, orderId);

    // Customer receipt: ONLY on this real unpaid -> paid transition (the
    // alreadyPaid early return above never reaches here, so webhook replays
    // and double-confirms never send a second receipt). Advisory — the
    // notifier never throws and its own timeout bounds a Resend outage.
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

function isAlreadyPaid(order: Order): boolean {
  return order.paymentStatus === "paid";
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
  if (!updated.waveInvoiceId) return;
  const waveResult = await recordWavePaymentForOrder(orderId);
  if (!waveResult.ok) {
    payload.logger?.warn?.(
      `[orders] could not record Wave payment for ${updated.orderNumber ?? orderId}: ${waveResult.error}`
    );
  }
}
