import { roundMoney } from "@/lib/checkout";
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
 * - Does NOT touch `invoiceStatus` — Wave owns that axis later.
 * - Never logs secrets or card data (there is none by construction).
 */

const PAID_OR_LATER: Order["jobStatus"][] = [
  "paid",
  "sent_to_sinalite",
  "in_production",
  "shipped",
  "delivered",
];

export type MarkOrderPaidInput = {
  provider: string;
  reference: string;
  gross?: number;
  fee?: number;
  paidAt?: Date | string;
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

  if (input.gross != null && Number.isFinite(input.gross)) {
    const expectedTotal = existing.totals?.total;
    if (typeof expectedTotal !== "number" || !Number.isFinite(expectedTotal)) {
      return {
        ok: false,
        error: "order total is missing; cannot reconcile payment",
      };
    }
    if (roundMoney(input.gross) !== roundMoney(expectedTotal)) {
      return { ok: false, error: "payment amount does not match order total" };
    }
  }

  if (isAlreadyPaid(existing)) {
    return { ok: true, order: existing, alreadyPaid: true };
  }

  const paidAt = input.paidAt ? new Date(input.paidAt) : new Date();

  try {
    const updated = await payload.update({
      collection: "orders",
      id: orderId,
      overrideAccess: true,
      data: {
        ...(existing.jobStatus === "quote" ? { jobStatus: "paid" as const } : {}),
        paymentProvider: input.provider,
        paymentStatus: "paid",
        paymentReference: input.reference,
        paymentGross: input.gross,
        paymentFee: input.fee,
        paidAt: paidAt.toISOString(),
      },
    });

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
  if (order.paymentStatus === "paid") return true;
  return PAID_OR_LATER.includes(order.jobStatus);
}
