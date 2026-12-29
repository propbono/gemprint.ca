import { createHash } from "node:crypto";
import { roundMoney } from "@/lib/money";
import Stripe from "stripe";
import { stripeEnabled } from "../enabled";
import type {
  NormalizedPaymentEvent,
  PaymentOrder,
  PaymentOutcome,
  PaymentProvider,
  PaymentStartContext,
  PaymentStartResult,
} from "../types";
import { checkoutConfirmationUrls, checkoutOrigin } from "./checkout-urls";
import { type PendingClaimOutcome, claimPendingOrder } from "./pending-write";

/**
 * Stripe Checkout provider — the hosted Checkout Session rail (SAQ A).
 *
 * The server creates one `mode: "payment"` Checkout Session per order with
 * per-line `price_data` (no Stripe catalogue). The browser only ever redirects
 * to `session.url`; no card data touches this server. The session amount is
 * built entirely from the server-computed order totals — line items, a
 * "Design service" line for any summed per-line design fees, a delivery line
 * and an HST line when those totals are non-zero, minus a one-time
 * `amount_off` coupon when the order has a discount — and their net must
 * equal `order.totals.total` (asserted before we mint a session).
 *
 * Webhook handling verifies the `Stripe-Signature` header against the raw
 * request body with `stripe.webhooks.constructEvent` and reduces the
 * Checkout Session events (`checkout.session.completed`,
 * `checkout.session.async_payment_succeeded`,
 * `checkout.session.async_payment_failed`, `checkout.session.expired`) and
 * `payment_intent.payment_failed` to a `NormalizedPaymentEvent` for the
 * shared webhook router.
 *
 * Hosted Checkout post-payment messaging: after a successful card payment the
 * browser waits a few seconds while Stripe redirects back to `success_url`, so
 * the Session carries `custom_text.submit.message` (a short pre-payment note)
 * and `custom_text.after_submit.message` (what happens next). Stripe's hosted
 * Checkout accepts ONLY plain text here (up to 1200 characters, no markup and
 * no arbitrary clickable link or button); Stripe renders its own "return to
 * merchant" control, and a custom clickable post-payment link/button would
 * require switching to embedded Checkout in a future task.
 *
 * `start()` records the pending state on the order only while the order is
 * still `unpaid` or `pending` (`pending-write.ts`): if the order has already
 * been paid, refunded or failed, nothing is written, the freshly created
 * session is expired best-effort, and the start fails with the generic error.
 */

export const STRIPE_PROVIDER_ID = "stripe";

/** The single currency this store quotes and charges in. */
export const STRIPE_ORDER_CURRENCY = "cad";

/** Card statements read `<account prefix>* GEMPRINT` by default. */
const DEFAULT_STATEMENT_SUFFIX = "GEMPRINT";

/**
 * Stripe statement-descriptor suffixes must be Latin letters/digits only,
 * contain at least one letter, and be at most 22 characters (the account-level
 * prefix is set in the Stripe dashboard and is NOT configured here).
 */
const STATEMENT_SUFFIX_PATTERN = /^[A-Z0-9]{1,22}$/;

/**
 * Pre-payment note shown alongside Stripe's Pay button. Stripe hosted Checkout
 * renders `custom_text` as plain text only (no markup/links) and rejects any
 * message longer than 1200 characters.
 */
export const STRIPE_CHECKOUT_SUBMIT_MESSAGE =
  "After payment, you will be redirected back to Gemprint (gemprint.ca) to confirm your order.";

/**
 * Post-submission note shown after the customer clicks Pay while Stripe
 * confirms the payment and redirects back to Gemprint. Must stay truthful even
 * when a card attempt fails and Stripe keeps the customer on the page.
 */
export const STRIPE_CHECKOUT_AFTER_SUBMIT_MESSAGE =
  "Please wait while we confirm your payment and redirect you back to Gemprint (gemprint.ca) to finish your order. If your card payment did not go through, please check the message above and try again. If you are not redirected shortly, return to gemprint.ca.";

/** Dollar amount (already rounded to 2dp) -> Stripe minor units (cents). */
export function toCents(dollars: number): number {
  if (!Number.isFinite(dollars)) return 0;
  return Math.round(dollars * 100);
}

export { stripeEnabled };

/**
 * The statement-descriptor suffix sent to Stripe. Defaults to "GEMPRINT"; an
 * invalid env value falls back to the default rather than failing checkout.
 */
export function statementDescriptorSuffix(
  env: Record<string, string | undefined> = process.env
): string {
  const raw = (env.STRIPE_STATEMENT_SUFFIX ?? "").trim().toUpperCase();
  if (raw === "") return DEFAULT_STATEMENT_SUFFIX;
  if (!STATEMENT_SUFFIX_PATTERN.test(raw)) return DEFAULT_STATEMENT_SUFFIX;
  if (!/[A-Z]/.test(raw)) return DEFAULT_STATEMENT_SUFFIX;
  return raw;
}

export type StripeCheckoutLineItem = {
  quantity: number;
  price_data: {
    currency: "cad";
    unit_amount: number;
    product_data: { name: string; description?: string };
  };
};

/**
 * Build the Checkout line items from the server-computed order. Each order
 * item is a quantity-1 line priced at its `lineTotal` (the print price for
 * that quantity break); a non-zero summed design fee (`items[].designFee`,
 * kept separate from `lineTotal` on the order) adds a single "Design service"
 * line, a non-zero shipping total adds a delivery line and a non-zero tax
 * total adds an HST line. Any order-level discount is applied as a coupon in
 * `start()`.
 */
export function buildCheckoutLineItems(
  order: PaymentOrder
): StripeCheckoutLineItem[] {
  const lineItems: StripeCheckoutLineItem[] = (order.items ?? []).map(
    (item) => ({
      quantity: 1,
      price_data: {
        currency: "cad",
        unit_amount: toCents(item.lineTotal),
        product_data: {
          name: item.name,
          ...(item.description ? { description: item.description } : {}),
        },
      },
    })
  );

  const designFeeCents = orderDesignFeeCents(order);
  if (designFeeCents > 0) {
    lineItems.push({
      quantity: 1,
      price_data: {
        currency: "cad",
        unit_amount: designFeeCents,
        product_data: {
          name: "Design service",
          description: "Custom artwork created by our designers",
        },
      },
    });
  }

  const shipping = order.totals?.shipping;
  if (typeof shipping === "number" && shipping > 0) {
    lineItems.push({
      quantity: 1,
      price_data: {
        currency: "cad",
        unit_amount: toCents(shipping),
        product_data: {
          name: "Delivery",
          description: "Standard shipping",
        },
      },
    });
  }

  const tax = order.totals?.tax;
  if (typeof tax === "number" && tax > 0) {
    lineItems.push({
      quantity: 1,
      price_data: {
        currency: "cad",
        unit_amount: toCents(tax),
        product_data: {
          name: "HST (13%)",
          description: "Harmonized Sales Tax",
        },
      },
    });
  }

  return lineItems;
}

/** Summed per-line "Design it for me" fees (CAD, rounded) in Stripe cents. */
function orderDesignFeeCents(order: PaymentOrder): number {
  const total = (order.items ?? []).reduce((sum, item) => {
    const fee = item.designFee;
    return typeof fee === "number" && Number.isFinite(fee) && fee > 0
      ? sum + fee
      : sum;
  }, 0);
  return toCents(roundMoney(total));
}

function orderDiscountCents(order: PaymentOrder): number {
  const discount = order.totals?.discount;
  if (
    typeof discount !== "number" ||
    !Number.isFinite(discount) ||
    discount <= 0
  ) {
    return 0;
  }
  return toCents(discount);
}

async function persistPending(
  order: PaymentOrder,
  sessionId: string
): Promise<PendingClaimOutcome> {
  return claimPendingOrder({
    orderId: order.id,
    providerId: STRIPE_PROVIDER_ID,
    paymentReference: sessionId,
  });
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function sessionContentFingerprint(input: {
  order: PaymentOrder;
  lineItems: StripeCheckoutLineItem[];
  discountCents: number;
  sessionTotalCents: number;
  confirmationUrl: string;
  cancelUrl: string;
  statementSuffix: string;
}): string {
  return sha256Hex(
    JSON.stringify({
      orderId: String(input.order.id),
      orderNumber: input.order.orderNumber,
      lineItems: input.lineItems,
      discountCents: input.discountCents,
      sessionTotalCents: input.sessionTotalCents,
      confirmationUrl: input.confirmationUrl,
      cancelUrl: input.cancelUrl,
      statementSuffix: input.statementSuffix,
    })
  );
}

async function retrieveSessionBestEffort(
  stripe: Stripe,
  sessionId: string
): Promise<Stripe.Checkout.Session | null> {
  try {
    return await stripe.checkout.sessions.retrieve(sessionId);
  } catch {
    return null;
  }
}

function isReusableOpenSession(
  session: Stripe.Checkout.Session,
  fingerprint: string,
  sessionTotalCents: number,
  orderId: PaymentOrder["id"]
): boolean {
  return (
    session.status === "open" &&
    typeof session.url === "string" &&
    session.url.length > 0 &&
    session.metadata?.checkoutFingerprint === fingerprint &&
    session.metadata?.orderId === String(orderId) &&
    session.metadata?.brand === "gemprint" &&
    session.amount_total === sessionTotalCents &&
    (session.currency ?? "").toLowerCase() === STRIPE_ORDER_CURRENCY
  );
}

/**
 * Best-effort expiry of a Checkout Session we must not leave payable (the
 * pending claim was rejected because the order is already
 * paid/refunded/failed, or a total-scoped session replaced a stale pending
 * one). A failure here changes nothing: no pending state was written and the
 * caller still returns its generic start error.
 */
async function expireSessionBestEffort(
  stripe: Stripe,
  sessionId: string
): Promise<void> {
  try {
    await stripe.checkout.sessions.expire(sessionId);
  } catch {
    // Swallowed by design — the start already fails with a generic error.
  }
}

async function start(
  order: PaymentOrder,
  ctx: PaymentStartContext
): Promise<PaymentStartResult> {
  const secretKey = process.env.STRIPE_SECRET_KEY?.trim();
  if (!secretKey) {
    return { kind: "error", message: "Stripe is not configured." };
  }

  const lineItems = buildCheckoutLineItems(order);
  const discountCents = orderDiscountCents(order);

  // The sum of the Checkout line items net of any discount coupon MUST equal
  // the server order total.
  const lineItemSum = lineItems.reduce(
    (acc, item) => acc + item.price_data.unit_amount,
    0
  );
  const sessionTotalCents = lineItemSum - discountCents;
  const total = order.totals?.total;
  if (typeof total === "number" && Number.isFinite(total)) {
    if (sessionTotalCents !== toCents(total)) {
      return {
        kind: "error",
        message: "The order total does not match its line items.",
      };
    }
  }

  const stripe = new Stripe(secretKey, { apiVersion: Stripe.API_VERSION });
  const origin = checkoutOrigin(ctx);
  const { confirm: confirmationUrl, cancel: cancelUrl } =
    checkoutConfirmationUrls(origin, order.orderNumber);
  const statementSuffix = statementDescriptorSuffix();
  const fingerprint = sessionContentFingerprint({
    order,
    lineItems,
    discountCents,
    sessionTotalCents,
    confirmationUrl,
    cancelUrl,
    statementSuffix,
  });
  const previousReference = order.paymentReference?.trim();
  const previousIsStripe =
    order.paymentProvider == null ||
    order.paymentProvider === STRIPE_PROVIDER_ID;

  let session: Stripe.Checkout.Session | null = null;
  if (previousReference && previousIsStripe) {
    const existing = await retrieveSessionBestEffort(stripe, previousReference);
    if (
      existing &&
      isReusableOpenSession(existing, fingerprint, sessionTotalCents, order.id)
    ) {
      session = existing;
    }
  }

  if (!session) {
    const revision = typeof order.updatedAt === "string" ? order.updatedAt : "";
    const priorAttempt = previousIsStripe ? (previousReference ?? "") : "";
    const idempotencyKey = `order-${order.id}-${sha256Hex(
      JSON.stringify({ fingerprint, revision, priorAttempt })
    )}`;
    try {
      const discounts: Stripe.Checkout.SessionCreateParams.Discount[] = [];
      if (discountCents > 0) {
        const coupon = await stripe.coupons.create(
          {
            amount_off: discountCents,
            currency: STRIPE_ORDER_CURRENCY,
            duration: "once",
          },
          { idempotencyKey: `order-${order.id}-discount-${discountCents}` }
        );
        discounts.push({ coupon: coupon.id });
      }
      session = await stripe.checkout.sessions.create(
        {
          mode: "payment",
          line_items: lineItems,
          ...(discounts.length > 0 ? { discounts } : {}),
          success_url: confirmationUrl,
          cancel_url: cancelUrl,
          // Gemprint computes and adds its own HST line item, so Stripe
          // Automatic Tax must stay off or it applies a second 13% on top.
          automatic_tax: { enabled: false },
          // Hosted Checkout accepts plain text only here (max 1200 chars, no
          // markup/clickable links). A clickable post-payment button would need
          // embedded Checkout.
          custom_text: {
            submit: { message: STRIPE_CHECKOUT_SUBMIT_MESSAGE },
            after_submit: { message: STRIPE_CHECKOUT_AFTER_SUBMIT_MESSAGE },
          },
          metadata: {
            orderId: String(order.id),
            orderNumber: order.orderNumber,
            brand: "gemprint",
            checkoutFingerprint: fingerprint,
          },
          payment_intent_data: {
            statement_descriptor_suffix: statementSuffix,
            // The PaymentIntent Stripe mints for this Session needs the same
            // order identity so a `payment_intent.payment_failed` webhook can be
            // matched back to the order. Checkout does NOT copy the Session
            // metadata onto the PaymentIntent, so it is set explicitly here and
            // only here is it trustworthy as order identity.
            metadata: {
              orderId: String(order.id),
              orderNumber: order.orderNumber,
              brand: "gemprint",
            },
          },
        },
        { idempotencyKey }
      );
    } catch {
      return {
        kind: "error",
        message: "We could not start your payment — please try again.",
      };
    }
  }

  if (!session?.url) {
    return {
      kind: "error",
      message: "We could not start your payment — please try again.",
    };
  }

  const claim = await persistPending(order, session.id);
  if (claim !== "claimed") {
    // The pending write is conditional (see `pending-write.ts`): a rejected
    // claim means the order is already paid/refunded/failed, so nothing was
    // written and no paid reference was clobbered. The session we just created
    // is never handed to the browser on this path, and we expire it anyway so
    // it cannot stay payable. `failed` (a database error) keeps the session:
    // the content/revision-scoped idempotency key makes a retry return this
    // same session, which must still be usable.
    if (claim === "rejected") {
      await expireSessionBestEffort(stripe, session.id);
    }
    return {
      kind: "error",
      message: "We could not start your payment — please try again.",
    };
  }

  if (
    previousReference &&
    previousReference !== session.id &&
    previousIsStripe
  ) {
    await expireSessionBestEffort(stripe, previousReference);
  }

  return { kind: "redirect", url: session.url, reference: session.id };
}

export const stripeProvider: PaymentProvider = {
  id: STRIPE_PROVIDER_ID,
  label: "Card — Stripe",
  description: "Pay securely with a credit or debit card.",
  mode: "automatic",
  enabled: () => stripeEnabled(),
  start,
  verifyAndParseWebhook,
};

/**
 * Verify the `Stripe-Signature` header against the raw request body and reduce
 * the event to a `NormalizedPaymentEvent`.
 *
 * Returns `null` (never throws) when the request cannot be verified: the
 * `STRIPE_WEBHOOK_SECRET` is missing (fail closed), the signature header is
 * missing, or `constructEvent` rejects the signature. The shared router then
 * answers 400 — never 500 — for an unverifiable payload.
 */
async function verifyAndParseWebhook(
  request: Request,
  rawBody: string
): Promise<NormalizedPaymentEvent | null> {
  const webhookSecret = (process.env.STRIPE_WEBHOOK_SECRET ?? "").trim();
  if (!webhookSecret) return null;

  const signature = request.headers.get("stripe-signature");
  if (!signature) return null;

  let event: Stripe.Event;
  try {
    // `constructEvent` is a static on the Stripe namespace — no live client or
    // secret key is needed (the webhook secret is the verification key).
    event = Stripe.webhooks.constructEvent(rawBody, signature, webhookSecret);
  } catch {
    return null;
  }

  return normalizeStripeEvent(event);
}

/**
 * Reduce a verified Stripe event to the provider-neutral webhook shape.
 *
 * Paid path:
 * - `checkout.session.completed` / `checkout.session.async_payment_succeeded`
 *   with `payment_status === "paid"` AND our `metadata.orderId` AND
 *   `metadata.brand === "gemprint"` reduce to a `paid` outcome; gross is the
 *   session total in dollars (`amount_total / 100`) and must reconcile
 *   against the order in `markOrderPaid`.
 *
 * Non-paid path (recorded for the audit trail, never `paid`, never applied):
 * - `checkout.session.async_payment_failed` and `checkout.session.expired`
 *   carrying our trusted order identity reduce to a `failed` outcome.
 * - `payment_intent.payment_failed` carrying our trusted order identity (set
 *   via the Session's `payment_intent_data.metadata` in `start()` — Checkout
 *   does NOT copy Session metadata onto the PaymentIntent) reduces to a
 *   `failed` outcome.
 *
 * The failure events reduce to `failed` ONLY when the same brand/order-id
 * validation as the paid path passes (`metadata.orderId` non-empty AND
 * `metadata.brand === "gemprint"`); a failure event with missing or
 * untrusted metadata (e.g. another site on the shared Stripe account) is
 * `ignored`. The raw `event.type` is always kept for the audit trail, so the
 * recorded `type` distinguishes `async_payment_failed` / `expired` /
 * `payment_failed` even though they all share the `failed` outcome.
 *
 * Every other event type is `ignored` (recorded, never applied).
 *
 * Order identity comes ONLY from the metadata `start()` sets
 * (`metadata.orderId` + `metadata.brand`) — never from `client_reference_id`,
 * which other integrations on the shared account use for their own ids. The
 * provider reference is the payment intent id (falling back to the session
 * id, or the event id for a payment-intent failure without one).
 */
export function normalizeStripeEvent(
  event: Stripe.Event
): NormalizedPaymentEvent | null {
  const object = event.data.object as
    | Stripe.Checkout.Session
    | Stripe.PaymentIntent
    | null;

  if (event.type === "payment_intent.payment_failed") {
    return normalizePaymentIntentFailure(
      event,
      object as Stripe.PaymentIntent | null
    );
  }

  if (!STRIPE_CHECKOUT_EVENT_TYPES.has(event.type)) {
    return {
      provider: STRIPE_PROVIDER_ID,
      eventId: event.id,
      reference: event.id,
      outcome: "ignored",
      rawType: event.type,
    };
  }

  const session = object as Stripe.Checkout.Session | null;
  if (!session) {
    return {
      provider: STRIPE_PROVIDER_ID,
      eventId: event.id,
      reference: event.id,
      outcome: "ignored",
      rawType: event.type,
    };
  }

  const orderId = gemprintOrderIdFromMetadata(session.metadata);
  const paymentIntentId =
    typeof session.payment_intent === "string"
      ? session.payment_intent
      : (session.payment_intent?.id ?? null);
  const reference = paymentIntentId ?? session.id;
  const currency =
    typeof session.currency === "string" && session.currency.length > 0
      ? session.currency
      : STRIPE_ORDER_CURRENCY;
  const gross =
    typeof session.amount_total === "number"
      ? session.amount_total / 100
      : undefined;

  return {
    provider: STRIPE_PROVIDER_ID,
    eventId: event.id,
    ...(orderId ? { orderId } : {}),
    reference,
    outcome: sessionOutcome(event.type, session, orderId),
    gross,
    currency,
    rawType: event.type,
  };
}

/** Checkout Session event types this provider reduces to a real outcome. */
const STRIPE_CHECKOUT_EVENT_TYPES = new Set<string>([
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
  "checkout.session.async_payment_failed",
  "checkout.session.expired",
]);

/**
 * The trusted Gemprint order id from provider metadata, or `null` when the
 * metadata is missing or does not carry our `orderId` + `brand: "gemprint"`
 * markers (the same validation the paid path uses).
 */
function gemprintOrderIdFromMetadata(
  metadata: { [key: string]: string } | null | undefined
): string | null {
  const rawOrderId = metadata?.orderId;
  const rawBrand = metadata?.brand;
  if (
    typeof rawOrderId === "string" &&
    rawOrderId.trim() !== "" &&
    typeof rawBrand === "string" &&
    rawBrand.trim() === "gemprint"
  ) {
    return rawOrderId.trim();
  }
  return null;
}

/**
 * The outcome for a recognised Checkout Session event: only the paid types
 * can reduce to `paid`, and only the failure types reduce to `failed` (and
 * only when they carry our trusted order id — a foreign failure stays
 * `ignored`).
 */
function sessionOutcome(
  eventType: string,
  session: Stripe.Checkout.Session,
  orderId: string | null
): PaymentOutcome {
  if (
    eventType === "checkout.session.async_payment_failed" ||
    eventType === "checkout.session.expired"
  ) {
    return orderId ? "failed" : "ignored";
  }
  return orderId && session.payment_status === "paid" ? "paid" : "ignored";
}

/**
 * Reduce `payment_intent.payment_failed` to a `failed` outcome when the
 * intent carries our trusted order identity (set via
 * `payment_intent_data.metadata`), else `ignored`. Never `paid`.
 */
function normalizePaymentIntentFailure(
  event: Stripe.Event,
  intent: Stripe.PaymentIntent | null
): NormalizedPaymentEvent {
  const orderId = gemprintOrderIdFromMetadata(intent?.metadata);
  const reference =
    typeof intent?.id === "string" && intent.id.trim() !== ""
      ? intent.id
      : event.id;
  return {
    provider: STRIPE_PROVIDER_ID,
    eventId: event.id,
    ...(orderId ? { orderId } : {}),
    reference,
    outcome: orderId ? "failed" : "ignored",
    rawType: event.type,
  };
}
