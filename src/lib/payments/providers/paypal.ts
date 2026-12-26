import { roundMoney } from "@/lib/money";
import { getPayload } from "payload";
import config from "../../../../payload.config";
import { isEnabledFlag, paymentsGloballyEnabled } from "../flags";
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
  type PaypalCredentials,
  fetchPaypalAccessToken,
  parsePaypalAmountValue,
  paypalApiBase,
  paypalCredentials,
  paypalFetch,
} from "./paypal-client";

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
 * in CAD with the PayPal Order id as an idempotency key (`order-<orderId>`),
 * stores the PayPal Order id in `paymentReference`, and returns the PayPal
 * approve link as a redirect. No amount ever comes from the client.
 *
 * Webhook handling verifies every delivery against PayPal's
 * `/v1/notifications/verify-webhook-signature` endpoint (which needs
 * `PAYPAL_WEBHOOK_ID` plus the transmission headers) and fails closed — `null`
 * so the shared router answers 400 — whenever the webhook id, credentials, a
 * transmission header, or the verification call is missing/failing. A verified
 * `PAYMENT.CAPTURE.COMPLETED` carrying our `resource.custom_id` reduces to a
 * `paid` event; every other event (and any capture without a valid Gemprint
 * order id) reduces to `ignored` (200, never retried).
 */

/**
 * PayPal is enabled only when BOTH REST app credentials are present AND the
 * webhook id is configured AND the shared flags allow it. The global
 * `PAYMENTS_ENABLED` switch is checked FIRST (fail-closed: only `true`/`1` or
 * blank keeps payments on); then `PAYPAL_PAYMENTS_ENABLED` applies the same
 * rule to this rail (unset/blank defaults to enabled when credentials exist).
 *
 * `PAYPAL_WEBHOOK_ID` gates the rail too: without a verified-webhook backstop
 * a capture can succeed on the return trip and then fail to converge on
 * `markOrderPaid` (deadline expiry, transient error, client disconnect),
 * which would leave a charged order stuck in `pending`.
 */
export function paypalEnabled(
  env: Record<string, string | undefined> = process.env
): boolean {
  if (!paymentsGloballyEnabled(env)) return false;
  if (!isEnabledFlag(env.PAYPAL_PAYMENTS_ENABLED)) return false;
  if (paypalCredentials(env) == null) return false;
  return (env.PAYPAL_WEBHOOK_ID ?? "").trim() !== "";
}

/** The origin used to build absolute return/cancel URLs. */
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
): Promise<boolean> {
  try {
    const payload = await getPayload({ config });
    await payload.update({
      collection: "orders",
      id: order.id,
      overrideAccess: true,
      data: {
        paymentProvider: PAYPAL_PROVIDER_ID,
        paymentStatus: "pending",
        paymentReference: paypalOrderId,
      },
    });
    return true;
  } catch {
    return false;
  }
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

  const origin = resolveOrigin(ctx);
  const confirmationUrl = `${origin}/checkout/confirmation?order=${encodeURIComponent(
    order.orderNumber
  )}`;

  const requestBody = {
    intent: "CAPTURE",
    purchase_units: [
      {
        amount: {
          currency_code: PAYPAL_ORDER_CURRENCY.toUpperCase(),
          value: formatPaypalAmount(total),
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
          cancel_url: `${confirmationUrl}&cancelled=1`,
          user_action: "PAY_NOW",
          shipping_preference: "NO_SHIPPING",
          brand_name: "Gemprint",
        },
      },
    },
  };

  let paypalOrderId = "";
  let approveUrl = "";
  try {
    const response = await paypalFetch(
      `${baseUrl}/v2/checkout/orders`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
          Accept: "application/json",
          "PayPal-Request-Id": `order-${order.id}`,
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

  if (paypalOrderId === "" || approveUrl === "") {
    return { kind: "error", message: START_ERROR_MESSAGE };
  }

  const stored = await persistPending(order, paypalOrderId);
  if (!stored) {
    return { kind: "error", message: START_ERROR_MESSAGE };
  }

  return { kind: "redirect", url: approveUrl, reference: paypalOrderId };
}

// ── Webhook verification + normalization ────────────────────────────────────

type PaypalAmountShape = {
  currency_code?: unknown;
  value?: unknown;
};

type PaypalCaptureResource = {
  id?: unknown;
  custom_id?: unknown;
  invoice_id?: unknown;
  status?: unknown;
  amount?: PaypalAmountShape | null;
};

export type PaypalWebhookEvent = {
  id?: unknown;
  event_type?: unknown;
  type?: unknown;
  resource?: PaypalCaptureResource | null;
};

/** A positively-typed Gemprint order id (numeric, non-zero). */
const GEMPRINT_ORDER_ID_PATTERN = /^[1-9]\d*$/;

function captureIdOf(resource: PaypalCaptureResource | null): string {
  if (!resource) return "";
  return typeof resource.id === "string" ? resource.id.trim() : "";
}

/**
 * The Gemprint order id carried in `resource.custom_id`, or `null` when it is
 * missing or not a valid Gemprint order id (a foreign integration's capture on
 * the shared PayPal account, or malformed metadata).
 */
function gemprintOrderIdFromResource(
  resource: PaypalCaptureResource | null
): string | null {
  if (!resource) return null;
  const raw = resource.custom_id;
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  const candidate = String(raw).trim();
  return GEMPRINT_ORDER_ID_PATTERN.test(candidate) ? candidate : null;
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
 * Reduce a verified PayPal webhook event to the provider-neutral shape.
 *
 * - `PAYMENT.CAPTURE.COMPLETED` with a valid Gemprint `resource.custom_id`
 *   reduces to `paid`: reference is the capture id, gross is parsed from
 *   `resource.amount.value`, currency is lowercased from the capture amount.
 * - Any capture without our order id (foreign/missing metadata) or any other
 *   event type reduces to `ignored` (a verified event answered 200, never
 *   retried).
 * - A payload without an event id cannot be deduped, so it returns `null`
 *   (400) rather than risk a retry loop.
 */
export function normalizePaypalEvent(
  event: PaypalWebhookEvent
): NormalizedPaymentEvent | null {
  const eventId = typeof event.id === "string" ? event.id.trim() : "";
  if (eventId === "") return null;

  const rawType = rawEventType(event);
  const resource = event.resource ?? null;
  const captureId = captureIdOf(resource) || eventId;

  if (rawType !== "PAYMENT.CAPTURE.COMPLETED") {
    return {
      provider: PAYPAL_PROVIDER_ID,
      eventId,
      reference: captureId,
      outcome: "ignored",
      rawType,
    };
  }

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
    outcome: "paid",
    gross: parsedGross ?? undefined,
    currency: rawCurrency === "" ? undefined : rawCurrency,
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

export const paypalProvider: PaymentProvider = {
  id: PAYPAL_PROVIDER_ID,
  label: "PayPal",
  description: "Pay securely with your PayPal account or a card.",
  mode: "automatic",
  enabled: () => paypalEnabled(),
  start,
  verifyAndParseWebhook,
};
