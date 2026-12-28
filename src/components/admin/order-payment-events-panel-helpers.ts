/**
 * Pure helpers for the order "Payment" admin panel's payment-event visibility
 * (`order-payment-events-panel.tsx`). Kept separate so the display/selection
 * logic can be unit-tested without rendering the Payload UI.
 */

/** A `payment-events` row as returned by `GET /api/orders/:id/payment-events`. */
export type PaymentEventRow = {
  id?: number | string | null;
  provider?: string | null;
  eventId?: string | null;
  type?: string | null;
  status?: string | null;
  orderId?: string | null;
  reference?: string | null;
  gross?: number | null;
  currency?: string | null;
  outcome?: string | null;
  receivedAt?: string | null;
};

/** PayPal capture event types that signal a non-paid attempt worth surfacing. */
export const PAYPAL_FAILURE_EVENT_TYPES = [
  "PAYMENT.CAPTURE.PENDING",
  "PAYMENT.CAPTURE.DENIED",
] as const;

/**
 * Whether a payment-event row is a PayPal pending/denied capture attempt or a
 * synchronously declined approved-order capture (normalized `failed`).
 */
export function isPaypalFailureEvent(
  row: PaymentEventRow | null | undefined
): boolean {
  if (row?.provider !== "paypal") return false;
  if (row.outcome === "failed") return true;
  return (
    typeof row.type === "string" &&
    (PAYPAL_FAILURE_EVENT_TYPES as readonly string[]).includes(row.type)
  );
}

/**
 * The latest PayPal pending/denied capture event, or `null` when none. Ties
 * on `receivedAt` are broken by the first row encountered (the endpoint sorts
 * newest first, so that first row is the newer delivery).
 */
export function latestPaypalFailureEvent(
  rows: PaymentEventRow[] | null | undefined
): PaymentEventRow | null {
  let latest: PaymentEventRow | null = null;
  for (const row of rows ?? []) {
    if (!isPaypalFailureEvent(row)) continue;
    if (latest === null || (row.receivedAt ?? "") > (latest.receivedAt ?? "")) {
      latest = row;
    }
  }
  return latest;
}

/** Operator-friendly label for a PayPal failure/pending event type. */
export function paypalFailureTypeLabel(
  type: string | null | undefined,
  outcome?: string | null
): string {
  if (type === "PAYMENT.CAPTURE.PENDING") return "Capture pending";
  if (type === "PAYMENT.CAPTURE.DENIED") return "Capture denied";
  if (type === "CHECKOUT.ORDER.APPROVED" && outcome === "failed") {
    return "Capture failed";
  }
  return type ?? "Unknown event";
}

/** Operator-friendly attempted amount (`150.86 CAD`), or "". */
export function formatAttemptAmount(row: PaymentEventRow): string {
  if (typeof row.gross !== "number" || !Number.isFinite(row.gross)) return "";
  const currency = (row.currency ?? "").trim().toUpperCase();
  const amount = row.gross.toFixed(2);
  return currency === "" ? amount : `${amount} ${currency}`;
}

/** Short operator-friendly timestamp (`2026-12-24 15:48 UTC`), or "". */
export function formatReceivedAt(value: string | null | undefined): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const iso = date.toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

export function paymentEventsEndpoint(
  apiRoute: string,
  id: number | string
): string {
  return `${apiRoute}/orders/${id}/payment-events`;
}
