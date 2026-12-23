import type { Order } from "@/payload-types";

/**
 * Pure display helpers shared by the account order list and order detail page.
 *
 * No React, no Payload — so the label maps, option-label extraction from a
 * stored order item and money/date formatting stay unit-testable.
 */

const JOB_STATUS_LABELS: Record<Order["jobStatus"], string> = {
  quote: "Quote",
  paid: "Paid",
  sent_to_sinalite: "Sent to SinaLite",
  in_production: "In production",
  shipped: "Shipped",
  delivered: "Delivered",
  on_hold: "On hold",
  cancelled: "Cancelled",
};

export function jobStatusLabel(status: Order["jobStatus"]): string {
  return JOB_STATUS_LABELS[status] ?? status;
}

const PAYMENT_STATUS_LABELS: Record<Order["paymentStatus"], string> = {
  unpaid: "Unpaid",
  pending: "Payment pending",
  paid: "Paid",
  failed: "Payment failed",
  refunded: "Refunded",
};

export function paymentStatusLabel(status: Order["paymentStatus"]): string {
  return PAYMENT_STATUS_LABELS[status] ?? status;
}

const INVOICE_STATUS_LABELS: Record<Order["invoiceStatus"], string> = {
  none: "Not invoiced",
  DRAFT: "Draft",
  SAVED: "Saved",
  UNSENT: "Unsent",
  SENT: "Sent",
  VIEWED: "Viewed",
  PARTIAL: "Partially paid",
  PAID: "Paid",
  UNPAID: "Unpaid",
  OVERDUE: "Overdue",
  OVERPAID: "Overpaid",
};

export function invoiceStatusLabel(status: Order["invoiceStatus"]): string {
  return INVOICE_STATUS_LABELS[status] ?? status;
}

/** Customer-facing order detail path for an order number. */
export function orderDetailHref(orderNumber: string): string {
  return `/account/orders/${encodeURIComponent(orderNumber)}`;
}

/** Chosen option labels stored on an order item (`items[].options.labels`). */
export function storedOptionLabels(options: unknown): string[] {
  if (!options || typeof options !== "object" || Array.isArray(options)) {
    return [];
  }
  const labels = (options as { labels?: unknown }).labels;
  if (!Array.isArray(labels)) return [];
  return labels.filter(
    (label): label is string =>
      typeof label === "string" && label.trim().length > 0
  );
}

/** Display date for an order timestamp (e.g. "December 26, 2026"). */
export function formatOrderDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-CA", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

/** Format a CAD amount as "$12.34" (missing/invalid values render as $0.00). */
export function formatCad(value: number | null | undefined): string {
  const safe = typeof value === "number" && Number.isFinite(value) ? value : 0;
  return `$${safe.toFixed(2)}`;
}
