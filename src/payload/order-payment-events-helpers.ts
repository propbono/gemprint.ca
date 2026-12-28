/**
 * Pure helpers for the order "Payment attempts" admin panel
 * (`order-payment-events-panel.tsx`), kept separate from the component so the
 * classification/formatting can be unit-tested without rendering the Payload
 * UI.
 *
 * The `payment-events` collection stores the raw provider event type on its
 * `type` field (see `src/collections/PaymentEvents.ts`). A failed or expired
 * Stripe attempt reduces to a `failed` outcome but keeps its raw event type,
 * so the panel identifies "failed attempt" rows by their raw type and never
 * by the order's `paymentStatus` (which stays `pending` so the customer can
 * retry).
 */

/** Stripe event types that represent a failed/expired payment attempt. */
export const STRIPE_FAILURE_EVENT_TYPES = [
  "checkout.session.async_payment_failed",
  "checkout.session.expired",
  "payment_intent.payment_failed",
] as const;

export type PaymentFailureEventType =
  (typeof STRIPE_FAILURE_EVENT_TYPES)[number];

const FAILURE_TYPE_LABELS: Record<PaymentFailureEventType, string> = {
  "checkout.session.async_payment_failed": "Card payment failed (async)",
  "checkout.session.expired": "Checkout session expired",
  "payment_intent.payment_failed": "Card payment failed",
};

export function isPaymentFailureType(
  type: unknown
): type is PaymentFailureEventType {
  return (
    typeof type === "string" &&
    (STRIPE_FAILURE_EVENT_TYPES as readonly string[]).includes(type)
  );
}

/** Operator-friendly label for a failed/expired attempt's raw event type. */
export function failureTypeLabel(type: unknown): string {
  if (isPaymentFailureType(type)) return FAILURE_TYPE_LABELS[type];
  return typeof type === "string" ? type : "";
}

export type PaymentEventRow = {
  id: number | string;
  provider: string | null;
  eventId: string | null;
  type: string | null;
  orderId: string | null;
  status: string | null;
  receivedAt: string | null;
};

/**
 * Map a `payment-events` document to the panel row shape, keeping only the
 * fields the operator-facing panel renders (never any secret).
 */
export function toPaymentEventRow(doc: {
  id?: number | string | null;
  provider?: string | null;
  eventId?: string | null;
  type?: string | null;
  orderId?: string | null;
  status?: string | null;
  receivedAt?: string | null;
}): PaymentEventRow {
  return {
    id: doc.id ?? 0,
    provider: doc.provider ?? null,
    eventId: doc.eventId ?? null,
    type: doc.type ?? null,
    orderId: doc.orderId ?? null,
    status: doc.status ?? null,
    receivedAt: doc.receivedAt ?? null,
  };
}

/**
 * Keep only the failed/expired-attempt rows for one order, newest first. A
 * row is kept when its `orderId` matches the order AND its raw `type` is one
 * of the known Stripe failure event types (non-paid outcomes that carry no
 * failure type — e.g. `ignored` foreign events — are deliberately not shown
 * as attempts).
 */
export function selectFailureAttempts(
  rows: PaymentEventRow[],
  orderId: number | string
): PaymentEventRow[] {
  const orderIdString = String(orderId);
  return rows
    .filter(
      (row) => row.orderId === orderIdString && isPaymentFailureType(row.type)
    )
    .sort((a, b) => {
      const at = a.receivedAt ? Date.parse(a.receivedAt) : 0;
      const bt = b.receivedAt ? Date.parse(b.receivedAt) : 0;
      if (Number.isNaN(at)) return 1;
      if (Number.isNaN(bt)) return -1;
      return bt - at;
    });
}

/** Short operator-friendly timestamp (`2026-12-26 00:16 UTC`), or "". */
export function formatReceivedAt(value: string | null | undefined): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const iso = date.toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}
