/**
 * Payment provider contract — the extensible seam every payment rail plugs
 * into (Stripe, PayPal and Interac e-Transfer).
 *
 * Adding a rail means writing one provider module that implements
 * `PaymentProvider`, registering it in `registry.ts`, and setting its env
 * vars. Automatic rails need nothing else; manual (operator-confirmed) rails
 * also wire a confirmation endpoint on the orders collection (see
 * `payload/order-status-endpoints.ts`). This file is types only — no provider
 * implementation and no gateway SDK lives here (see `providers/stripe.ts` and
 * `providers/interac.ts`).
 */

/**
 * A provider's stable id, e.g. "stripe", "paypal", "interac". It is
 * stored verbatim on the order's `paymentProvider` field (free text, NOT an
 * enum) so a new rail never needs a schema change.
 */
export type PaymentProviderId = string;

/**
 * One line a provider renders on its payment page. `lineTotal` is the
 * server-computed total for this line's quantity break (in dollars, already
 * rounded to 2dp) — providers must never accept a client-supplied amount.
 */
export type PaymentOrderItem = {
  /** Product + selected options, e.g. "Business Cards — 3.5 x 1.75". */
  name: string;
  /** Quantity + options, e.g. "250 × 1 Side, Gloss AQ". */
  description?: string | null;
  quantity: number;
  /** Print price for this line's quantity only — never includes `designFee`. */
  lineTotal: number;
  /** Flat "Design it for me" fee for this line (CAD, 0 when none). */
  designFee?: number | null;
};

/**
 * The subset of an order a provider needs to start a payment. Deliberately
 * minimal: providers receive the server-computed order (id + order number +
 * totals + line items) and must never accept a client-supplied amount.
 */
export type PaymentOrder = {
  id: number | string;
  orderNumber: string;
  /** The rail currently recorded on the order, when any. */
  paymentProvider?: string | null;
  /** The session/order reference currently recorded on the order, when any. */
  paymentReference?: string | null;
  /** Last mutation timestamp — used to scope retry idempotency to the order revision. */
  updatedAt?: string | null;
  totals?: {
    subtotal?: number | null;
    discount?: number | null;
    tax?: number | null;
    shipping?: number | null;
    total?: number | null;
  } | null;
  items?: PaymentOrderItem[];
};

export type PaymentStartContext = {
  /** The checkout origin (e.g. the site URL), used to build success/cancel URLs. */
  requestOrigin?: string;
};

/**
 * A serializable provider summary for the checkout UI (no functions or
 * server-only SDK references), so the server component can hand the enabled
 * rails to the client component without leaking the registry.
 */
export type PaymentMethodOption = {
  id: PaymentProviderId;
  label: string;
  description: string;
  mode: "automatic" | "manual";
};

/**
 * Instructions shown to the customer for a manual rail (e.g. Interac
 * e-Transfer): where to send the payment and what reference to include so the
 * incoming transfer can be matched back to the order.
 */
export type PaymentInstructions = {
  /** Human-readable steps (recipient, amount, and the memo to include). */
  instructions: string;
  /** A reference code the customer must include with the transfer. */
  referenceCode?: string;
  /** Where to send the payment (email / account), when applicable. */
  payee?: string;
};

export type PaymentStartResult =
  | { kind: "redirect"; url: string; reference: string }
  | {
      kind: "instructions";
      instructions: PaymentInstructions;
      reference: string;
    }
  | { kind: "error"; message: string };

export type PaymentOutcome = "paid" | "failed" | "refunded" | "ignored";

/**
 * A provider-neutral webhook event, produced by a provider's
 * `verifyAndParseWebhook`. Every automatic rail reduces its own webhook shape
 * (Stripe `checkout.session.completed`, PayPal `PAYMENT.CAPTURE.COMPLETED`) to
 * this one shape, so the webhook router only ever knows about this type.
 */
export type NormalizedPaymentEvent = {
  provider: PaymentProviderId;
  /** The provider's event id — the dedupe key, together with `provider`. */
  eventId: string;
  /** The Gemprint order id, when the provider carries it in session/event metadata. */
  orderId?: string | number | null;
  /** The Gemprint order number, when the provider carries it (e.g. PayPal invoice_id). */
  orderNumber?: string | null;
  /** The provider's payment reference (session / intent / capture id). */
  reference: string;
  outcome: PaymentOutcome;
  /** Server-reconciled gross amount, when the provider reports one. */
  gross?: number;
  /** Processing fee, when the provider reports one. */
  fee?: number;
  /** The provider-reported currency (e.g. "cad"), reconciled against the order. */
  currency?: string;
  /** The provider's raw event type, kept for the audit trail. */
  rawType?: string;
};

export interface PaymentProvider {
  id: PaymentProviderId;
  /** What the customer sees, e.g. "Credit card". */
  label: string;
  description: string;
  /** "automatic" rails confirm via webhook; "manual" rails are operator-confirmed. */
  mode: "automatic" | "manual";
  /** Env-driven availability, e.g. STRIPE_SECRET_KEY is present. */
  enabled(): boolean;
  /** Create the payment session / instructions for an order. */
  start(
    order: PaymentOrder,
    ctx: PaymentStartContext
  ): Promise<PaymentStartResult>;
  /**
   * Automatic rails only: verify the webhook signature and reduce the event to
   * a `NormalizedPaymentEvent`. Returns `null` (or throws) when the request
   * cannot be verified, so the router answers 400.
   *
   * `rawBody` is the already-read request body — the webhook route reads it
   * once (a `Request` body cannot be read twice) and passes it alongside the
   * `Request`, whose headers carry the provider's signature header(s).
   */
  verifyAndParseWebhook?(
    request: Request,
    rawBody: string
  ): Promise<NormalizedPaymentEvent | null>;
  /**
   * Automatic rails only: optional follow-up work after a webhook is verified
   * and normalized. Some verified events require server-side provider work
   * before they can be applied (e.g. PayPal `CHECKOUT.ORDER.APPROVED` triggers
   * a server-side capture). Return the final event to apply; throw to signal a
   * retryable failure (the router answers 500 and records nothing so the
   * provider redelivers).
   */
  resolveWebhookEvent?(
    event: NormalizedPaymentEvent
  ): Promise<NormalizedPaymentEvent>;
}
