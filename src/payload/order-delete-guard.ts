import type { Order } from "@/payload-types";
import { APIError, type CollectionBeforeDeleteHook } from "payload";

/**
 * Delete guard for orders: deleting an order that is already paid or has a
 * Wave invoice would silently release a customer-facing `GEM-####` number
 * (the number is on invoices, receipts and e-mails already sent). Those
 * orders must be cancelled with `jobStatus: "cancelled"` instead.
 *
 * Unpaid, un-invoiced orders (a fresh quote, or a storefront checkout that
 * never got past a pending payment) can still be deleted — nothing has been
 * sent to the customer for them.
 *
 * Real field shapes on `orders`:
 * - `paymentStatus`: `unpaid | pending | paid | failed | refunded`
 * - `invoiceStatus`: `none | DRAFT | SAVED | UNSENT | SENT | VIEWED | PARTIAL |
 *   PAID | UNPAID | OVERDUE | OVERPAID`
 * - `waveInvoiceId` / `waveInvoiceNumber` / `waveInvoicedAt`: populated when
 *   the Wave invoice exists
 */

export type OrderDeleteGuardShape = Pick<
  Order,
  | "orderNumber"
  | "paymentStatus"
  | "paidAt"
  | "invoiceStatus"
  | "waveInvoiceId"
  | "waveInvoiceNumber"
  | "waveInvoicedAt"
>;

/**
 * `paymentStatus` values that mean no money is on record for the order.
 * Everything else (`paid`, `failed`, `refunded`) is a recorded payment: a
 * provider reference may exist and the order must be cancelled, not deleted.
 */
const PAYMENT_STATUSES_WITHOUT_RECORDED_PAYMENT: ReadonlySet<string> = new Set([
  "unpaid",
  "pending",
]);

/** True when the order has a recorded payment (or a confirmed paid date). */
export function hasRecordedPayment(
  order: Pick<Order, "paymentStatus" | "paidAt">
): boolean {
  const status = order.paymentStatus;
  if (
    typeof status === "string" &&
    !PAYMENT_STATUSES_WITHOUT_RECORDED_PAYMENT.has(status)
  ) {
    return true;
  }
  return Boolean(order.paidAt);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

/**
 * True when the order has a Wave invoice: a Wave invoice id/number/timestamp
 * is present, or `invoiceStatus` has moved off `none`.
 */
export function hasWaveInvoice(
  order: Pick<
    Order,
    "invoiceStatus" | "waveInvoiceId" | "waveInvoiceNumber" | "waveInvoicedAt"
  >
): boolean {
  if (isNonEmptyString(order.waveInvoiceId)) return true;
  if (isNonEmptyString(order.waveInvoiceNumber)) return true;
  if (order.waveInvoicedAt) return true;
  const status = order.invoiceStatus;
  return typeof status === "string" && status !== "none";
}

/**
 * Operator-facing reason the order cannot be deleted, or `null` when deleting
 * it is allowed. Pure so it can be unit tested without Payload.
 */
export function orderDeleteBlockReason(
  order: OrderDeleteGuardShape
): string | null {
  const blockers: string[] = [];

  if (hasRecordedPayment(order)) {
    blockers.push(
      `a recorded payment (payment status: ${order.paymentStatus})`
    );
  }
  if (hasWaveInvoice(order)) {
    const detail = isNonEmptyString(order.waveInvoiceId)
      ? `wave invoice id ${order.waveInvoiceId}`
      : `invoice status: ${order.invoiceStatus}`;
    blockers.push(`a Wave invoice (${detail})`);
  }

  if (blockers.length === 0) return null;

  const label = isNonEmptyString(order.orderNumber)
    ? `Order ${order.orderNumber}`
    : "This order";
  return `${label} cannot be deleted because it has ${blockers.join(" and ")}. Set the job status to "cancelled" instead — deleting it would release a customer-facing order number.`;
}

/**
 * Payload `beforeDelete` hook. Refuses to hard-delete a paid or invoiced
 * order with a clear error (an `APIError` so the admin toast shows the
 * message verbatim rather than a generic field-validation string).
 */
export const preventDeletingPaidOrInvoicedOrder: CollectionBeforeDeleteHook =
  async ({ id, req }) => {
    const order = await req.payload
      .findByID({
        collection: "orders",
        id,
        depth: 0,
        overrideAccess: true,
        disableErrors: true,
        req,
      })
      .catch(() => null);

    // Missing order: let Payload's normal not-found handling answer.
    if (!order) return;

    const message = orderDeleteBlockReason(order);
    if (!message) return;

    throw new APIError(message, 400);
  };
