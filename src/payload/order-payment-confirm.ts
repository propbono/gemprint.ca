import { markOrderPaid } from "@/lib/payments/mark-order-paid";
import { INTERAC_PROVIDER_ID } from "@/lib/payments/providers/interac";
import type { Order } from "@/payload-types";
import type { CollectionAfterChangeHook } from "payload";

/**
 * Operator confirmation for a manual rail (Interac e-Transfer).
 *
 * The simplest native path: an operator opens the order in Payload admin and
 * ticks `operatorPaymentConfirmed` when the e-Transfer has arrived. This
 * `afterChange` hook then routes through the SAME `markOrderPaid` convergence
 * point the webhook router uses — no second "mark paid" path.
 *
 * Idempotent and recursion-safe:
 * - Fires whenever `operatorPaymentConfirmed` is ticked and the order is not yet
 *   `paymentStatus: "paid"`, so a failed attempt can be retried in place.
 * - The nested update `markOrderPaid` performs sets `paymentStatus: "paid"`,
 *   which short-circuits the guard — the hook cannot recurse.
 * - An order that is already `paymentStatus: "paid"` is left untouched.
 * - `invoiceStatus` is never set directly (Wave owns that axis; `markOrderPaid`
 *   may refresh it from Wave when mirroring the payment).
 */

export function shouldConfirmManualPayment(
  doc:
    | Pick<
        Order,
        "operatorPaymentConfirmed" | "paymentStatus" | "paymentProvider"
      >
    | null
    | undefined
): boolean {
  if (!doc || doc.operatorPaymentConfirmed !== true) return false;
  if (doc.paymentStatus === "paid") return false;
  if (doc.paymentProvider !== INTERAC_PROVIDER_ID) return false;
  return true;
}

export async function confirmManualPaymentAfterChange({
  doc,
  req,
}: Parameters<CollectionAfterChangeHook>[0]): Promise<unknown> {
  const order = doc as Order;
  if (!shouldConfirmManualPayment(order)) {
    return doc;
  }

  const result = await markOrderPaid(order.id, {
    provider: INTERAC_PROVIDER_ID,
    reference: order.orderNumber ?? String(order.id),
    gross: order.totals?.total ?? undefined,
  });

  if (!result.ok) {
    req?.payload?.logger?.error?.(
      `[orders] operator payment confirmation failed for ${order.orderNumber ?? order.id}: ${result.error}`
    );
    return doc;
  }

  return result.order;
}
