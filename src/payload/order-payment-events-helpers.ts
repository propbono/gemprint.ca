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
 *
 * PayPal pending/denied captures (`PAYMENT.CAPTURE.PENDING`,
 * `PAYMENT.CAPTURE.DENIED`) and synchronously declined captures (recorded
 * with the normalized `failed` outcome) are surfaced through the same panel:
 * each row carries the capture/attempt `reference`, `gross` and `currency` so
 * an operator can look the decline up in the PayPal dashboard.
 */

/** Stripe event types that represent a failed/expired payment attempt. */
export const STRIPE_FAILURE_EVENT_TYPES = [
  "checkout.session.async_payment_failed",
  "checkout.session.expired",
  "payment_intent.payment_failed",
] as const;

/** PayPal capture event types that represent a non-paid (pending/denied) attempt. */
export const PAYPAL_FAILURE_EVENT_TYPES = [
  "PAYMENT.CAPTURE.PENDING",
  "PAYMENT.CAPTURE.DENIED",
] as const;

export type PaymentFailureEventType =
  | (typeof STRIPE_FAILURE_EVENT_TYPES)[number]
  | (typeof PAYPAL_FAILURE_EVENT_TYPES)[number];

const FAILURE_TYPE_LABELS: Record<PaymentFailureEventType, string> = {
  "checkout.session.async_payment_failed": "Card payment failed (async)",
  "checkout.session.expired": "Checkout session expired",
  "payment_intent.payment_failed": "Card payment failed",
  "PAYMENT.CAPTURE.PENDING": "Capture pending",
  "PAYMENT.CAPTURE.DENIED": "Capture denied",
};

export function isPaymentFailureType(
  type: unknown
): type is PaymentFailureEventType {
  return (
    typeof type === "string" &&
    Object.prototype.hasOwnProperty.call(FAILURE_TYPE_LABELS, type)
  );
}

/** Whether a payment-event row is a PayPal pending/denied/failed capture. */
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
 * Whether a row is a failed/expired/pending/denied payment attempt worth
 * surfacing to operators: a known failure event type (Stripe or PayPal) or a
 * PayPal row already normalized to the `failed` outcome (a synchronously
 * declined capture, whose raw type may be the approval event or the generic
 * `failed` fallback the return trip records).
 */
export function isFailureAttemptRow(row: PaymentEventRow): boolean {
  return isPaymentFailureType(row.type) || isPaypalFailureEvent(row);
}

/**
 * Whether a row records a PayPal capture that was declined/failed (never a
 * still-processing `PENDING` capture): the normalized `failed` outcome (a
 * permanent 4xx capture decline on the return trip or the approved webhook) or
 * the raw `PAYMENT.CAPTURE.DENIED` webhook type. Used by the confirmation page
 * to show the failure state and offer a retry while the order stays pending.
 */
export function isPaypalDeclinedAttempt(
  row: PaymentEventRow | null | undefined
): boolean {
  if (row?.provider !== "paypal") return false;
  if (row.outcome === "failed") return true;
  return row.type === "PAYMENT.CAPTURE.DENIED";
}

/** The newest PayPal attempt row for one order, or `null` when none. */
export function latestPaypalAttemptRow(
  rows: PaymentEventRow[],
  orderId: number | string
): PaymentEventRow | null {
  const orderIdString = String(orderId);
  let latest: PaymentEventRow | null = null;
  for (const row of rows ?? []) {
    if (row.provider !== "paypal" || row.orderId !== orderIdString) continue;
    if (latest === null || (row.receivedAt ?? "") > (latest.receivedAt ?? "")) {
      latest = row;
    }
  }
  return latest;
}

/**
 * True when the order's newest PayPal attempt was declined/failed (a denied
 * capture or a synchronously declined capture). `false` when there is no
 * PayPal attempt or the newest one is still pending/completed.
 */
export function lastPaypalAttemptDeclined(
  rows: PaymentEventRow[],
  orderId: number | string
): boolean {
  return isPaypalDeclinedAttempt(latestPaypalAttemptRow(rows, orderId));
}

/** Operator-friendly label for a failed/expired attempt's raw event type. */
export function failureTypeLabel(
  type: unknown,
  outcome?: string | null
): string {
  if (isPaymentFailureType(type)) return FAILURE_TYPE_LABELS[type];
  if (outcome === "failed") return "Capture failed";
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
  reference: string | null;
  gross: number | null;
  currency: string | null;
  outcome: string | null;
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
  reference?: string | null;
  gross?: number | null;
  currency?: string | null;
  outcome?: string | null;
}): PaymentEventRow {
  return {
    id: doc.id ?? 0,
    provider: doc.provider ?? null,
    eventId: doc.eventId ?? null,
    type: doc.type ?? null,
    orderId: doc.orderId ?? null,
    status: doc.status ?? null,
    receivedAt: doc.receivedAt ?? null,
    reference: doc.reference ?? null,
    gross:
      typeof doc.gross === "number" && Number.isFinite(doc.gross)
        ? doc.gross
        : null,
    currency: doc.currency ?? null,
    outcome: doc.outcome ?? null,
  };
}

/**
 * Keep only the failed/expired/pending/denied-attempt rows for one order,
 * newest first. A row is kept when its `orderId` matches the order AND it is a
 * known failure attempt (Stripe failure event type, PayPal pending/denied
 * capture, or a PayPal row normalized to `failed`). Non-paid outcomes that
 * carry no failure signal — e.g. `ignored` foreign events — are deliberately
 * not shown as attempts.
 */
export function selectFailureAttempts(
  rows: PaymentEventRow[],
  orderId: number | string
): PaymentEventRow[] {
  const orderIdString = String(orderId);
  return rows
    .filter((row) => row.orderId === orderIdString && isFailureAttemptRow(row))
    .sort((a, b) => {
      const at = a.receivedAt ? Date.parse(a.receivedAt) : 0;
      const bt = b.receivedAt ? Date.parse(b.receivedAt) : 0;
      if (Number.isNaN(at)) return 1;
      if (Number.isNaN(bt)) return -1;
      return bt - at;
    });
}

/** Operator-friendly attempted amount (`150.86 CAD`), or "". */
export function formatAttemptAmount(row: PaymentEventRow): string {
  if (typeof row.gross !== "number" || !Number.isFinite(row.gross)) return "";
  const currency = (row.currency ?? "").trim().toUpperCase();
  const amount = row.gross.toFixed(2);
  return currency === "" ? amount : `${amount} ${currency}`;
}

/** Operator-friendly provider name for an attempt row, or "". */
export function providerLabel(provider: string | null | undefined): string {
  if (provider === "paypal") return "PayPal";
  if (provider === "stripe") return "Stripe";
  if (provider === "interac") return "Interac e-Transfer";
  return typeof provider === "string" ? provider : "";
}

/** Short operator-friendly timestamp (`2026-12-26 00:16 UTC`), or "". */
export function formatReceivedAt(value: string | null | undefined): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const iso = date.toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}
