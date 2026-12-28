import { createHash } from "node:crypto";
import { roundMoney } from "@/lib/money";
import type { Order } from "@/payload-types";
import { getPayload } from "payload";
import config from "../../../../payload.config";
import { paypalEnabled } from "../enabled";
import type {
  NormalizedPaymentEvent,
  PaymentOrder,
  PaymentProvider,
  PaymentStartContext,
  PaymentStartResult,
} from "../types";
import {
  PAYPAL_API_TIMEOUT_MS,
  PAYPAL_ORDER_CURRENCY,
  PAYPAL_PROVIDER_ID,
  type PaypalAmountShape,
  type PaypalCredentials,
  fetchPaypalAccessToken,
  parsePaypalAmountValue,
  paypalApiBase,
  paypalCredentials,
  paypalFetch,
} from "./paypal-client";
import { captureAndVerifyPaypalOrder } from "./paypal-reconcile";
import { type PendingClaimOutcome, claimPendingOrder } from "./pending-write";
import { checkoutConfirmationUrls, checkoutOrigin } from "./checkout-urls";

export {
  PAYPAL_API_TIMEOUT_MS,
  PAYPAL_ORDER_CURRENCY,
  PAYPAL_PROVIDER_ID,
  paypalApiBase,
  paypalEnvironment,
} from "./paypal-client";

/**
 * PayPal Checkout provider — the automatic PayPal Orders v2 rail.
 *
 * `start()` exchanges the REST app credentials for an OAuth2 token, creates a
 * PayPal Order (`intent: CAPTURE`) for the server-computed `order.totals.total`
 * in CAD with an idempotency key scoped to the order content/revision
 * (`order-<orderId>-<sha256>`), stores the PayPal Order id in
 * `paymentReference`, and returns the PayPal approve link as a redirect. A
 * recorded pending Order is reused only when it is still `CREATED` and matches
 * the current order identity/amount/currency, so an edited order mints a fresh
 * Order instead of replaying a stale approve link. No amount ever comes from
 * the client. The pending write is conditional (`pending-write.ts`): when the
 * order is no longer `unpaid`/`pending` (already paid, refunded or failed)
 * nothing is written and the start fails with the generic error. PayPal has no
 * endpoint to cancel an unapproved Order, so the freshly created one is simply
 * never recorded (the PayPal Order is never payable without the approve link,
 * which is never returned on that path) and lapses on PayPal's own expiry.
 *
 * Webhook handling verifies every delivery against PayPal's
 * `/v1/notifications/verify-webhook-signature` endpoint (which needs
 * `PAYPAL_WEBHOOK_ID` plus the transmission headers) and fails closed — `null`
 * so the shared router answers 400 — whenever the webhook id, credentials, a
 * transmission header, or the verification call is missing/failing. A verified
 * `PAYMENT.CAPTURE.COMPLETED` carrying our `resource.custom_id` reduces to a
 * `paid` event. A verified `CHECKOUT.ORDER.APPROVED` carrying our purchase
 * unit's `custom_id` (or `invoice_id`) triggers a server-side capture through
 * the same helper/idempotency key as the confirmation return trip, so a buyer
 * who never returns to the browser is still captured; transient capture
 * failures throw so the router answers a retryable 500 without recording the
 * event. A verified `PAYMENT.CAPTURE.PENDING` / `PAYMENT.CAPTURE.DENIED` with
 * our `custom_id` reduces to a non-paid event the router records in the audit
 * trail without mutating the order. Foreign/unknown orders and every other
 * event type are `ignored` (200, never retried).
 */

export { paypalEnabled };

/** Dollar amount (rounded to 2dp) -> PayPal's decimal string ("150.86"). */
export function formatPaypalAmount(dollars: number): string {
  return roundMoney(dollars).toFixed(2);
}

type PaypalLink = { href?: unknown; rel?: unknown };

type PaypalOrderCreateResponse = {
  id?: unknown;
  links?: PaypalLink[] | null;
};

export function approveUrlFromLinks(
  links: PaypalLink[] | null | undefined
): string {
  if (!Array.isArray(links)) return "";
  const approve =
    links.find((link) => link?.rel === "approve") ??
    links.find((link) => link?.rel === "payer-action");
  return typeof approve?.href === "string" ? approve.href.trim() : "";
}

async function persistPending(
  order: PaymentOrder,
  paypalOrderId: string
): Promise<PendingClaimOutcome> {
  return claimPendingOrder({
    orderId: order.id,
    providerId: PAYPAL_PROVIDER_ID,
    paymentReference: paypalOrderId,
  });
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

type PaypalOrderLookupResponse = {
  id?: unknown;
  status?: unknown;
  links?: PaypalLink[] | null;
  purchase_units?: PaypalPurchaseUnitShape[] | null;
};

async function retrieveOrderBestEffort(
  baseUrl: string,
  accessToken: string,
  paypalOrderId: string
): Promise<PaypalOrderLookupResponse | null> {
  try {
    const response = await paypalFetch(
      `${baseUrl}/v2/checkout/orders/${encodeURIComponent(paypalOrderId)}`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: "application/json",
        },
      },
      PAYPAL_API_TIMEOUT_MS
    );
    if (!response.ok) return null;
    const data = (await response.json()) as PaypalOrderLookupResponse;
    return data && typeof data === "object" ? data : null;
  } catch {
    return null;
  }
}

function isReusableOpenPaypalOrder(
  data: PaypalOrderLookupResponse,
  order: PaymentOrder,
  expectedAmount: string
): boolean {
  if (data.status !== "CREATED") return false;
  const units = Array.isArray(data.purchase_units)
    ? data.purchase_units
    : [];
  const unit = units[0];
  if (!unit || typeof unit !== "object") return false;
  const customId =
    typeof unit.custom_id === "string" ? unit.custom_id.trim() : "";
  const invoiceId =
    typeof unit.invoice_id === "string" ? unit.invoice_id.trim() : "";
  const orderNumber =
    typeof order.orderNumber === "string" ? order.orderNumber.trim() : "";
  const identityMatches =
    customId === String(order.id) ||
    (orderNumber !== "" && invoiceId === orderNumber);
  if (!identityMatches) return false;
  const currency =
    typeof unit.amount?.currency_code === "string"
      ? unit.amount.currency_code.trim().toLowerCase()
      : "";
  if (currency !== PAYPAL_ORDER_CURRENCY) return false;
  const amount = parsePaypalAmountValue(unit.amount?.value);
  return amount != null && formatPaypalAmount(amount) === expectedAmount;
}

function orderContentFingerprint(input: {
  order: PaymentOrder;
  amountValue: string;
  confirmationUrl: string;
  cancelUrl: string;
}): string {
  return sha256Hex(
    JSON.stringify({
      orderId: String(input.order.id),
      orderNumber: input.order.orderNumber,
      amountValue: input.amountValue,
      confirmationUrl: input.confirmationUrl,
      cancelUrl: input.cancelUrl,
    })
  );
}

const START_ERROR_MESSAGE =
  "We could not start your PayPal payment — please try again.";

async function start(
  order: PaymentOrder,
  ctx: PaymentStartContext
): Promise<PaymentStartResult> {
  const credentials = paypalCredentials();
  if (!credentials) {
    return { kind: "error", message: START_ERROR_MESSAGE };
  }

  const total = order.totals?.total;
  if (typeof total !== "number" || !Number.isFinite(total)) {
    return { kind: "error", message: START_ERROR_MESSAGE };
  }

  const baseUrl = paypalApiBase();
  const accessToken = await fetchPaypalAccessToken(credentials, { baseUrl });
  if (!accessToken) {
    return { kind: "error", message: START_ERROR_MESSAGE };
  }

  const origin = checkoutOrigin(ctx);
  const { confirm: confirmationUrl, cancel: cancelUrl } =
    checkoutConfirmationUrls(origin, order.orderNumber);
  const amountValue = formatPaypalAmount(total);
  const fingerprint = orderContentFingerprint({
    order,
    amountValue,
    confirmationUrl,
    cancelUrl,
  });
  const previousReference = order.paymentReference?.trim();
  const previousIsPaypal =
    order.paymentProvider == null ||
    order.paymentProvider === PAYPAL_PROVIDER_ID;

  const requestBody = {
    intent: "CAPTURE",
    purchase_units: [
      {
        amount: {
          currency_code: PAYPAL_ORDER_CURRENCY.toUpperCase(),
          value: amountValue,
        },
        custom_id: String(order.id),
        invoice_id: order.orderNumber,
        description: `Gemprint order ${order.orderNumber}`,
      },
    ],
    payment_source: {
      paypal: {
        experience_context: {
          return_url: confirmationUrl,
          cancel_url: cancelUrl,
          user_action: "PAY_NOW",
          shipping_preference: "NO_SHIPPING",
          brand_name: "Gemprint",
        },
      },
    },
  };

  let paypalOrderId = "";
  let approveUrl = "";
  if (previousReference && previousIsPaypal) {
    const existing = await retrieveOrderBestEffort(
      baseUrl,
      accessToken,
      previousReference
    );
    if (existing && isReusableOpenPaypalOrder(existing, order, amountValue)) {
      paypalOrderId =
        typeof existing.id === "string" ? existing.id.trim() : "";
      approveUrl = approveUrlFromLinks(existing.links);
    }
  }

  if (paypalOrderId === "" || approveUrl === "") {
    paypalOrderId = "";
    approveUrl = "";
    const revision = typeof order.updatedAt === "string" ? order.updatedAt : "";
    const priorAttempt = previousIsPaypal ? (previousReference ?? "") : "";
    const idempotencyKey = `order-${order.id}-${sha256Hex(
      JSON.stringify({ fingerprint, revision, priorAttempt })
    )}`;
    try {
      const response = await paypalFetch(
        `${baseUrl}/v2/checkout/orders`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json",
            Accept: "application/json",
            "PayPal-Request-Id": idempotencyKey,
          },
          body: JSON.stringify(requestBody),
        },
        PAYPAL_API_TIMEOUT_MS
      );
      if (!response.ok) {
        return { kind: "error", message: START_ERROR_MESSAGE };
      }
      const data = (await response.json()) as PaypalOrderCreateResponse;
      paypalOrderId = typeof data.id === "string" ? data.id.trim() : "";
      approveUrl = approveUrlFromLinks(data.links);
    } catch {
      return { kind: "error", message: START_ERROR_MESSAGE };
    }
  }

  if (paypalOrderId === "" || approveUrl === "") {
    return { kind: "error", message: START_ERROR_MESSAGE };
  }

  const claim = await persistPending(order, paypalOrderId);
  if (claim !== "claimed") {
    // Conditional pending write (see `pending-write.ts`): `rejected` means the
    // order is already paid/refunded/failed, so no pending downgrade was
    // recorded and no paid reference was clobbered. PayPal's Orders v2 API has
    // no call to cancel an unapproved Order, so there is nothing to clean up
    // remotely — and the approve link is never returned on this path.
    return { kind: "error", message: START_ERROR_MESSAGE };
  }

  return { kind: "redirect", url: approveUrl, reference: paypalOrderId };
}

// ── Webhook verification + normalization ────────────────────────────────────

type PaypalPurchaseUnitShape = {
  custom_id?: unknown;
  invoice_id?: unknown;
  amount?: PaypalAmountShape | null;
};

type PaypalWebhookResource = {
  id?: unknown;
  custom_id?: unknown;
  invoice_id?: unknown;
  status?: unknown;
  amount?: PaypalAmountShape | null;
  purchase_units?: PaypalPurchaseUnitShape[] | null;
};

export type PaypalWebhookEvent = {
  id?: unknown;
  event_type?: unknown;
  type?: unknown;
  resource?: PaypalWebhookResource | null;
};

/** A positively-typed Gemprint order id (numeric, non-zero). */
const GEMPRINT_ORDER_ID_PATTERN = /^[1-9]\d*$/;

function captureIdOf(resource: PaypalWebhookResource | null): string {
  if (!resource) return "";
  return typeof resource.id === "string" ? resource.id.trim() : "";
}

function firstPurchaseUnit(
  resource: PaypalWebhookResource | null
): PaypalPurchaseUnitShape | null {
  if (!resource) return null;
  if (!Array.isArray(resource.purchase_units)) return null;
  const unit = resource.purchase_units[0];
  return unit && typeof unit === "object" ? unit : null;
}

function gemprintOrderIdFromValue(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const candidate = String(value).trim();
  return GEMPRINT_ORDER_ID_PATTERN.test(candidate) ? candidate : null;
}

/**
 * The Gemprint order id carried in `resource.custom_id`, or `null` when it is
 * missing or not a valid Gemprint order id (a foreign integration's capture on
 * the shared PayPal account, or malformed metadata).
 */
function gemprintOrderIdFromResource(
  resource: PaypalWebhookResource | null
): string | null {
  if (!resource) return null;
  return gemprintOrderIdFromValue(resource.custom_id);
}

function rawEventType(event: PaypalWebhookEvent): string {
  if (typeof event.event_type === "string" && event.event_type.trim() !== "") {
    return event.event_type.trim();
  }
  if (typeof event.type === "string" && event.type.trim() !== "") {
    return event.type.trim();
  }
  return "";
}

/**
 * Reduce a `PAYMENT.CAPTURE.*` event carrying a capture resource. The
 * outcome is decided by the caller (COMPLETED → `paid`, DENIED → `failed`,
 * PENDING → `ignored`): a missing/invalid order id always reduces to
 * `ignored` regardless of the requested outcome, matching the
 * foreign-capture path.
 */
function normalizeCaptureEvent(
  eventId: string,
  rawType: string,
  resource: PaypalWebhookResource | null,
  outcome: "paid" | "failed" | "ignored"
): NormalizedPaymentEvent {
  const captureId = captureIdOf(resource) || eventId;
  const orderId = gemprintOrderIdFromResource(resource);
  if (!orderId) {
    return {
      provider: PAYPAL_PROVIDER_ID,
      eventId,
      reference: captureId,
      outcome: "ignored",
      rawType,
    };
  }

  const amount = resource?.amount ?? null;
  const parsedGross = parsePaypalAmountValue(amount?.value);
  const rawCurrency =
    typeof amount?.currency_code === "string"
      ? amount.currency_code.trim().toLowerCase()
      : "";

  return {
    provider: PAYPAL_PROVIDER_ID,
    eventId,
    orderId,
    reference: captureId,
    outcome,
    gross: parsedGross ?? undefined,
    currency: rawCurrency === "" ? undefined : rawCurrency,
    rawType,
  };
}

/**
 * Reduce a verified PayPal webhook event to the provider-neutral shape.
 *
 * - `PAYMENT.CAPTURE.COMPLETED` with a valid Gemprint `resource.custom_id`
 *   reduces to `paid`: reference is the capture id, gross is parsed from
 *   `resource.amount.value`, currency is lowercased from the capture amount.
 * - `PAYMENT.CAPTURE.DENIED` and `PAYMENT.CAPTURE.PENDING` with a valid
 *   Gemprint `resource.custom_id` reduce to non-paid outcomes (`failed` /
 *   `ignored`) carrying the same capture reference and amount/currency, so
 *   the router records them in the audit trail without ever marking the order
 *   paid or mutating its payment status.
 * - `CHECKOUT.ORDER.APPROVED` carrying a Gemprint `purchase_units[0].custom_id`
 *   or `invoice_id` reduces to an `ignored` event marked for the server-side
 *   capture resolver (`resolveApprovedPaypalWebhook`), which captures the
 *   approved order idempotently and turns it into a `paid` event. Foreign
 *   approved orders (no Gemprint identity) stay `ignored` (200).
 * - Any capture without our order id (foreign/missing metadata) or any other
 *   event type reduces to `ignored` (a verified event answered 200, never
 *   retried).
 * - A payload without an event id cannot be deduped, so it returns `null`
 *   (400) rather than risk a retry loop.
 */
function normalizeApprovedEvent(
  eventId: string,
  rawType: string,
  resource: PaypalWebhookResource | null
): NormalizedPaymentEvent {
  const paypalOrderId = captureIdOf(resource);
  const unit = firstPurchaseUnit(resource);
  const customOrderId = gemprintOrderIdFromValue(unit?.custom_id);
  const invoiceId =
    typeof unit?.invoice_id === "string" ? unit.invoice_id.trim() : "";
  const orderNumber = invoiceId === "" ? null : invoiceId;
  const hasOrderIdentity = Boolean(customOrderId || orderNumber);
  if (paypalOrderId && hasOrderIdentity) {
    return {
      provider: PAYPAL_PROVIDER_ID,
      eventId,
      ...(customOrderId ? { orderId: customOrderId } : {}),
      orderNumber,
      reference: paypalOrderId,
      outcome: "ignored",
      rawType,
    };
  }
  return {
    provider: PAYPAL_PROVIDER_ID,
    eventId,
    reference: paypalOrderId || eventId,
    outcome: "ignored",
    rawType,
  };
}

export function normalizePaypalEvent(
  event: PaypalWebhookEvent
): NormalizedPaymentEvent | null {
  const eventId = typeof event.id === "string" ? event.id.trim() : "";
  if (eventId === "") return null;

  const rawType = rawEventType(event);
  const resource = event.resource ?? null;

  if (rawType === "CHECKOUT.ORDER.APPROVED") {
    return normalizeApprovedEvent(eventId, rawType, resource);
  }

  if (rawType === "PAYMENT.CAPTURE.COMPLETED") {
    return normalizeCaptureEvent(eventId, rawType, resource, "paid");
  }

  if (rawType === "PAYMENT.CAPTURE.DENIED") {
    return normalizeCaptureEvent(eventId, rawType, resource, "failed");
  }

  if (rawType === "PAYMENT.CAPTURE.PENDING") {
    return normalizeCaptureEvent(eventId, rawType, resource, "ignored");
  }

  return {
    provider: PAYPAL_PROVIDER_ID,
    eventId,
    reference: captureIdOf(resource) || eventId,
    outcome: "ignored",
    rawType,
  };
}

const TRANSMISSION_HEADERS = [
  "paypal-transmission-id",
  "paypal-transmission-time",
  "paypal-transmission-sig",
  "paypal-cert-url",
  "paypal-auth-algo",
] as const;

async function verifyPaypalWebhook(
  credentials: PaypalCredentials,
  webhookId: string,
  headers: Record<string, string>,
  webhookEvent: unknown
): Promise<boolean> {
  const baseUrl = paypalApiBase();
  const accessToken = await fetchPaypalAccessToken(credentials, { baseUrl });
  if (!accessToken) return false;
  try {
    const response = await paypalFetch(
      `${baseUrl}/v1/notifications/verify-webhook-signature`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          auth_algo: headers["paypal-auth-algo"],
          cert_url: headers["paypal-cert-url"],
          transmission_id: headers["paypal-transmission-id"],
          transmission_sig: headers["paypal-transmission-sig"],
          transmission_time: headers["paypal-transmission-time"],
          webhook_id: webhookId,
          webhook_event: webhookEvent,
        }),
      },
      PAYPAL_API_TIMEOUT_MS
    );
    if (!response.ok) return false;
    const data = (await response.json()) as {
      verification_status?: unknown;
    };
    return data.verification_status === "SUCCESS";
  } catch {
    return false;
  }
}

/**
 * Verify a PayPal webhook delivery server-side and normalize it.
 *
 * Fails closed (`null` → router 400) when `PAYPAL_WEBHOOK_ID` or the REST app
 * credentials are missing, any transmission header is absent, the body is not
 * JSON, or PayPal's verify-webhook-signature call fails/returns anything other
 * than `SUCCESS`.
 */
async function verifyAndParseWebhook(
  request: Request,
  rawBody: string
): Promise<NormalizedPaymentEvent | null> {
  const env = process.env;
  const webhookId = (env.PAYPAL_WEBHOOK_ID ?? "").trim();
  const credentials = paypalCredentials(env);
  if (webhookId === "" || !credentials) return null;

  const headers: Record<string, string> = {};
  for (const header of TRANSMISSION_HEADERS) {
    const value = request.headers.get(header)?.trim() ?? "";
    if (value === "") return null;
    headers[header] = value;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }

  const verified = await verifyPaypalWebhook(
    credentials,
    webhookId,
    headers,
    parsed
  );
  if (!verified) return null;

  return normalizePaypalEvent(parsed as PaypalWebhookEvent);
}

/**
 * Resolve a verified `CHECKOUT.ORDER.APPROVED` webhook into a `paid` event by
 * capturing the approved PayPal Order server-side (same capture helper and
 * idempotency key `capture-<orderId>` as the confirmation return trip) and
 * verifying the capture against the server order. This makes capture
 * independent of the browser: a buyer who closes the tab after approving is
 * still captured.
 *
 * Throws only on transient capture failures (token/network/5xx/429) so the
 * router answers a retryable 500 and records nothing (PayPal redelivers). A
 * permanent 4xx capture decline reduces to a `failed` event carrying the order
 * id, reference and amount so the router records it as an auditable failed
 * attempt without marking the order paid. A pre-capture
 * amount/currency/identity or non-approved-order mismatch returns the event
 * unchanged (`ignored`, 200) without capturing. Foreign or unknown orders (no
 * matching Gemprint order) stay `ignored` (200).
 */
export async function resolveApprovedPaypalWebhook(
  event: NormalizedPaymentEvent
): Promise<NormalizedPaymentEvent> {
  if (event.provider !== PAYPAL_PROVIDER_ID) return event;
  if (event.rawType !== "CHECKOUT.ORDER.APPROVED") return event;
  const paypalOrderId =
    typeof event.reference === "string" ? event.reference.trim() : "";
  if (paypalOrderId === "") return event;

  const order = await loadApprovedOrderForCapture(event, paypalOrderId);
  if (!order) return event;

  const captured = await captureAndVerifyPaypalOrder(
    { id: order.id, orderNumber: order.orderNumber, totals: order.totals },
    paypalOrderId
  );
  if (!captured.ok) {
    if (captured.reason === "permanent") {
      if (captured.cause !== "declined") return event;
      const gross = order.totals?.total;
      return {
        ...event,
        orderId: String(order.id),
        outcome: "failed",
        gross:
          typeof gross === "number" && Number.isFinite(gross)
            ? gross
            : event.gross,
        currency: PAYPAL_ORDER_CURRENCY,
      };
    }
    throw new Error("paypal approved order capture failed");
  }

  return {
    ...event,
    orderId: String(order.id),
    reference: captured.reference,
    outcome: "paid",
    gross: captured.gross,
    currency: PAYPAL_ORDER_CURRENCY,
  };
}

/**
 * Load the Gemprint order a verified `CHECKOUT.ORDER.APPROVED` event refers
 * to, or `null` when it has no Gemprint identity or is not a pending PayPal
 * order waiting on this exact PayPal Order id (so the caller stays `ignored`).
 */
async function loadApprovedOrderForCapture(
  event: NormalizedPaymentEvent,
  paypalOrderId: string
): Promise<Order | null> {
  const directOrderId =
    event.orderId != null && String(event.orderId).trim() !== ""
      ? String(event.orderId).trim()
      : null;
  const orderNumber =
    typeof event.orderNumber === "string" ? event.orderNumber.trim() : "";
  // Unknown/foreign approved orders carry neither our order id nor an invoice
  // number: stay ignored (200) without touching the database.
  if (directOrderId == null && orderNumber === "") return null;

  const payload = await getPayload({ config });
  const orderId =
    directOrderId ?? (await lookupOrderIdByNumber(payload, orderNumber));
  if (orderId == null) return null;

  const order = await payload.findByID({
    collection: "orders",
    id: orderId,
    depth: 0,
    overrideAccess: true,
    disableErrors: true,
  });
  if (!order) return null;
  if (order.paymentStatus !== "pending") return null;
  if (order.paymentProvider !== PAYPAL_PROVIDER_ID) return null;
  if (order.paymentReference !== paypalOrderId) return null;
  return order;
}

async function lookupOrderIdByNumber(
  payload: Awaited<ReturnType<typeof getPayload>>,
  orderNumber: string
): Promise<string | null> {
  const trimmed = orderNumber.trim();
  if (trimmed === "") return null;
  const result = await payload.find({
    collection: "orders",
    where: { orderNumber: { equals: trimmed } },
    limit: 1,
    depth: 0,
    overrideAccess: true,
  });
  const doc = result?.docs?.[0];
  return doc?.id != null ? String(doc.id) : null;
}

export const paypalProvider: PaymentProvider = {
  id: PAYPAL_PROVIDER_ID,
  label: "PayPal",
  description: "Pay securely with your PayPal account or a card.",
  mode: "automatic",
  enabled: () => paypalEnabled(),
  start,
  verifyAndParseWebhook,
  resolveWebhookEvent: resolveApprovedPaypalWebhook,
};
