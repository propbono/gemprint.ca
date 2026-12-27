import Stripe from "stripe";
import { stripeEnabled } from "../enabled";
import type {
  NormalizedPaymentEvent,
  PaymentOrder,
  PaymentProvider,
  PaymentStartContext,
  PaymentStartResult,
} from "../types";
import { type PendingClaimOutcome, claimPendingOrder } from "./pending-write";

/**
 * Stripe Checkout provider — the hosted Checkout Session rail (SAQ A).
 *
 * The server creates one `mode: "payment"` Checkout Session per order with
 * per-line `price_data` (no Stripe catalogue). The browser only ever redirects
 * to `session.url`; no card data touches this server. The session amount is
 * built entirely from the server-computed order totals — line items, plus a
 * delivery line and an HST line when those totals are non-zero — and their sum
 * must equal `order.totals.total` (asserted before we mint a session).
 *
 * Webhook handling verifies the `Stripe-Signature` header against the raw
 * request body with `stripe.webhooks.constructEvent` and reduces
 * `checkout.session.completed` / `checkout.session.async_payment_succeeded`
 * to a `NormalizedPaymentEvent` for the shared webhook router.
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
 * been paid or refunded, nothing is written, the freshly created session is
 * expired best-effort, and the start fails with the generic error.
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
 * item is a quantity-1 line priced at its `lineTotal` (the server's price for
 * that quantity break); a non-zero shipping total adds a delivery line and a
 * non-zero tax total adds an HST line, so the sum equals `order.totals.total`.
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

/** The origin used to build absolute success/cancel URLs. */
function resolveOrigin(
  ctx: PaymentStartContext,
  env: Record<string, string | undefined> = process.env
): string {
  const candidate =
    ctx.requestOrigin?.trim() ||
    env.NEXT_PUBLIC_BASE_URL?.trim() ||
    "http://localhost:3000";
  return candidate.replace(/\/+$/, "");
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

/**
 * Best-effort expiry of a Checkout Session we must not leave payable (the
 * pending claim was rejected because the order is already paid/refunded). A
 * failure here changes nothing: no pending state was written and the caller
 * still returns its generic start error.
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

  // The sum of the Checkout line items MUST equal the server order total.
  const total = order.totals?.total;
  if (typeof total === "number" && Number.isFinite(total)) {
    const sum = lineItems.reduce(
      (acc, item) => acc + item.price_data.unit_amount,
      0
    );
    if (sum !== toCents(total)) {
      return {
        kind: "error",
        message: "The order total does not match its line items.",
      };
    }
  }

  const stripe = new Stripe(secretKey, { apiVersion: Stripe.API_VERSION });
  const origin = resolveOrigin(ctx);

  let session: Stripe.Checkout.Session;
  try {
    session = await stripe.checkout.sessions.create(
      {
        mode: "payment",
        line_items: lineItems,
        success_url: `${origin}/checkout/confirmation?order=${encodeURIComponent(
          order.orderNumber
        )}`,
        cancel_url: `${origin}/checkout/confirmation?order=${encodeURIComponent(
          order.orderNumber
        )}&cancelled=1`,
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
        },
        payment_intent_data: {
          statement_descriptor_suffix: statementDescriptorSuffix(),
        },
      },
      {
        idempotencyKey: `order-${order.id}`,
      }
    );
  } catch {
    return {
      kind: "error",
      message: "We could not start your payment — please try again.",
    };
  }

  if (!session.url) {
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
    // the `order-<id>` idempotency key makes a retry return this same session,
    // which must still be usable.
    if (claim === "rejected") {
      await expireSessionBestEffort(stripe, session.id);
    }
    return {
      kind: "error",
      message: "We could not start your payment — please try again.",
    };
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
 * - `checkout.session.completed` / `checkout.session.async_payment_succeeded`
 *   with `payment_status === "paid"` AND our `metadata.orderId` AND
 *   `metadata.brand === "gemprint"` reduce to a `paid` outcome; gross is the
 *   session total in dollars (`amount_total / 100`) and must reconcile
 *   against the order in `markOrderPaid`.
 * - Those event types with any other `payment_status`, or with no
 *   `metadata.orderId`, or without our `metadata.brand` marker (e.g. another
 *   site's sessions on the shared Stripe account), reduce to an `ignored`
 *   outcome (a valid, signed event we deliberately do not act on, answered
 *   200 by the router).
 * - Every other event type is `ignored` (recorded for the audit trail, never
 *   applied).
 *
 * Order identity comes ONLY from the metadata `start()` sets
 * (`metadata.orderId` + `metadata.brand`) — never from `client_reference_id`,
 * which other integrations on the shared account use for their own ids. The
 * provider reference is the payment intent id (falling back to the session
 * id).
 */
export function normalizeStripeEvent(
  event: Stripe.Event
): NormalizedPaymentEvent | null {
  const session =
    event.type === "checkout.session.completed" ||
    event.type === "checkout.session.async_payment_succeeded"
      ? (event.data.object as Stripe.Checkout.Session | null)
      : null;

  if (!session) {
    return {
      provider: STRIPE_PROVIDER_ID,
      eventId: event.id,
      reference: event.id,
      outcome: "ignored",
      rawType: event.type,
    };
  }

  const rawOrderId = session.metadata?.orderId;
  const rawBrand = session.metadata?.brand;
  const orderId =
    typeof rawOrderId === "string" &&
    rawOrderId.trim() !== "" &&
    typeof rawBrand === "string" &&
    rawBrand.trim() === "gemprint"
      ? rawOrderId.trim()
      : null;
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
    outcome: orderId && session.payment_status === "paid" ? "paid" : "ignored",
    gross,
    currency,
    rawType: event.type,
  };
}
