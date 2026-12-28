import { roundMoney } from "@/lib/money";
import { markOrderPaid } from "../mark-order-paid";
import { recordPaymentEvent } from "../payment-events";
import {
  PAYPAL_ORDER_CURRENCY,
  PAYPAL_PROVIDER_ID,
  type PaypalCredentials,
  fetchPaypalAccessToken,
  parsePaypalAmountValue,
  paypalApiBase,
  paypalCredentials,
  paypalFetch,
} from "./paypal-client";

/**
 * Server-side capture + reconciliation for PayPal Checkout.
 *
 * The same capture path serves two triggers:
 * - the confirmation-page return trip (`reconcilePaypalOrder`), when the webhook
 *   may lag, and
 * - the verified `CHECKOUT.ORDER.APPROVED` webhook (`resolveWebhookEvent` in
 *   `paypal.ts` → `captureAndVerifyPaypalOrder`), so a buyer who approves on
 *   PayPal and never lands back on `/checkout/confirmation` (closed tab,
 *   dropped network) is still captured server-side without depending on the
 *   browser.
 *
 * For a pending order with a PayPal Order id in `paymentReference` (or carried
 * by the approved webhook) we:
 *
 * 1. GET the PayPal Order (`/v2/checkout/orders/{id}`).
 * 2. If it is APPROVED (not yet captured), first verify the approved unit's
 *    identity, amount and currency against the server order, then POST the
 *    capture (`/v2/checkout/orders/{id}/capture`) with the idempotency key
 *    `capture-<orderId>`. An already-captured order (HTTP 422 /
 *    `ORDER_ALREADY_CAPTURED`) is re-read with GET instead, so the return trip
 *    and the webhook can race safely.
 * 3. Only when the final order is `COMPLETED` and the capture is `COMPLETED`,
 *    is CAD, has a gross matching `order.totals.total` (via `roundMoney`), and
 *    carries this exact order's `custom_id` (or `invoice_id` matching the
 *    order number) do we call the single `markOrderPaid` convergence point.
 *
 * Never trusts a client amount. The return-trip helper never throws: a missing
 * credential, network/timeout error, or any mismatch resolves to `"pending"`
 * so the confirmation page always renders while the webhook remains the
 * backstop. A permanent 4xx capture decline on the return trip records a
 * terminal `failed` payment-event under a deterministic synthetic event id
 * without marking the order paid. The webhook resolver treats a pre-capture
 * amount/currency/identity or non-approved-order mismatch as permanent
 * (ignored 200, no capture), records a permanent 4xx capture decline as a
 * `failed` event, and only treats transient token/network/5xx/429 failures as
 * retryable (router 500).
 *
 * The whole sequence shares ONE overall deadline (`PAYPAL_RECONCILE_TIMEOUT_MS`,
 * 8s): each REST call receives only the time remaining in that budget, so the
 * confirmation page render can never block for the sum of four separate
 * timeouts even when PayPal is slow or down.
 */

export const PAYPAL_RECONCILE_TIMEOUT_MS = 8000;

type ReconcileDeadline = { remaining(): number };

function makeDeadline(timeoutMs: number): ReconcileDeadline {
  const end = Date.now() + Math.max(0, timeoutMs);
  return { remaining: () => Math.max(0, end - Date.now()) };
}

export type PaypalReconcileOrder = {
  id: number | string;
  orderNumber?: string | null;
  totals?: { total?: number | null } | null;
};

export type PaypalReconcileResult = "paid" | "pending";

export type PaypalCapturePermanentCause = "declined" | "mismatch";

export type PaypalCaptureResult =
  | { ok: true; reference: string; gross: number }
  | { ok: false; reason: "transient" }
  | { ok: false; reason: "permanent"; cause: PaypalCapturePermanentCause };

type PaypalAmountShape = {
  currency_code?: unknown;
  value?: unknown;
};

type PaypalCaptureShape = {
  id?: unknown;
  status?: unknown;
  amount?: PaypalAmountShape | null;
};

type PaypalPurchaseUnitShape = {
  custom_id?: unknown;
  invoice_id?: unknown;
  amount?: PaypalAmountShape | null;
  payments?: { captures?: PaypalCaptureShape[] | null } | null;
};

type PaypalOrderResponse = {
  id?: unknown;
  status?: unknown;
  purchase_units?: PaypalPurchaseUnitShape[] | null;
};

function asOrderResponse(value: unknown): PaypalOrderResponse | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as PaypalOrderResponse;
}

async function getOrder(
  baseUrl: string,
  accessToken: string,
  paypalOrderId: string,
  deadline: ReconcileDeadline
): Promise<PaypalOrderResponse | null> {
  const budget = deadline.remaining();
  if (budget <= 0) return null;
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
      budget
    );
    if (!response.ok) return null;
    let data: unknown;
    try {
      data = await response.json();
    } catch {
      return null;
    }
    return asOrderResponse(data);
  } catch {
    return null;
  }
}

function isAlreadyCapturedError(status: number, body: unknown): boolean {
  if (status !== 422) return false;
  if (body == null) return false;
  let serialized = "";
  try {
    serialized = JSON.stringify(body);
  } catch {
    return false;
  }
  return serialized.includes("ORDER_ALREADY_CAPTURED");
}

function isTransientCaptureStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

type CaptureAttempt =
  | { kind: "order"; order: PaypalOrderResponse }
  | { kind: "already-captured" }
  | { kind: "permanent" }
  | { kind: "transient" };

async function captureOrder(
  baseUrl: string,
  accessToken: string,
  paypalOrderId: string,
  orderId: number | string,
  deadline: ReconcileDeadline
): Promise<CaptureAttempt> {
  const budget = deadline.remaining();
  if (budget <= 0) return { kind: "transient" };
  try {
    const response = await paypalFetch(
      `${baseUrl}/v2/checkout/orders/${encodeURIComponent(paypalOrderId)}/capture`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
          Accept: "application/json",
          "PayPal-Request-Id": `capture-${orderId}`,
        },
      },
      budget
    );
    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    if (response.ok) {
      const order = asOrderResponse(body);
      return order ? { kind: "order", order } : { kind: "transient" };
    }
    if (isAlreadyCapturedError(response.status, body)) {
      return { kind: "already-captured" };
    }
    if (isTransientCaptureStatus(response.status)) {
      return { kind: "transient" };
    }
    return { kind: "permanent" };
  } catch {
    return { kind: "transient" };
  }
}

function approvedOrderMatches(
  orderData: PaypalOrderResponse,
  order: PaypalReconcileOrder,
  expectedTotal: number
): boolean {
  if (orderData.status !== "APPROVED") return false;
  const units = Array.isArray(orderData.purchase_units)
    ? orderData.purchase_units
    : [];
  const unit = units[0];
  if (!unit || typeof unit !== "object") return false;
  if (!purchaseUnitMatchesOrder(unit, order)) return false;

  const currency =
    typeof unit.amount?.currency_code === "string"
      ? unit.amount.currency_code.trim().toLowerCase()
      : "";
  if (currency !== PAYPAL_ORDER_CURRENCY) return false;
  const gross = parsePaypalAmountValue(unit.amount?.value);
  if (gross == null) return false;
  return roundMoney(gross) === roundMoney(expectedTotal);
}

function purchaseUnitMatchesOrder(
  unit: PaypalPurchaseUnitShape,
  order: PaypalReconcileOrder
): boolean {
  const customId =
    typeof unit.custom_id === "string" ? unit.custom_id.trim() : "";
  if (customId !== "" && customId === String(order.id)) return true;
  const invoiceId =
    typeof unit.invoice_id === "string" ? unit.invoice_id.trim() : "";
  const orderNumber =
    typeof order.orderNumber === "string" ? order.orderNumber.trim() : "";
  return orderNumber !== "" && invoiceId !== "" && invoiceId === orderNumber;
}

type VerifiedCapture = { captureId: string; gross: number };

function matchingCapture(
  capture: PaypalCaptureShape | null | undefined,
  expected: number
): VerifiedCapture | null {
  if (!capture || typeof capture !== "object") return null;
  if (capture.status !== "COMPLETED") return null;
  const captureId = typeof capture.id === "string" ? capture.id.trim() : "";
  if (captureId === "") return null;
  const currency =
    typeof capture.amount?.currency_code === "string"
      ? capture.amount.currency_code.trim().toLowerCase()
      : "";
  if (currency !== PAYPAL_ORDER_CURRENCY) return null;
  const gross = parsePaypalAmountValue(capture.amount?.value);
  if (gross == null) return null;
  if (roundMoney(gross) !== expected) return null;
  return { captureId, gross: roundMoney(gross) };
}

function verifiedCapture(
  orderData: PaypalOrderResponse,
  order: PaypalReconcileOrder,
  expectedTotal: number
): VerifiedCapture | null {
  if (orderData.status !== "COMPLETED") return null;
  const units = Array.isArray(orderData.purchase_units)
    ? orderData.purchase_units
    : [];
  const unit = units[0];
  if (!unit || typeof unit !== "object") return null;
  if (!purchaseUnitMatchesOrder(unit, order)) return null;

  const captures = unit.payments?.captures;
  if (!Array.isArray(captures)) return null;
  const expected = roundMoney(expectedTotal);
  for (const capture of captures) {
    const match = matchingCapture(capture, expected);
    if (match) return match;
  }
  return null;
}

/**
 * Capture an approved PayPal order (or re-read an already-captured one) until
 * we have the final order representation to verify. Returns `transient` when
 * the order cannot be resolved because of a network/5xx/429 failure, and
 * `permanent` when a pre-capture amount/currency/identity or non-approved-order
 * condition, or a permanent 4xx capture decline, means it must never be
 * captured or retried.
 */
type ResolveOrderForVerificationResult =
  | { kind: "order"; order: PaypalOrderResponse }
  | { kind: "permanent"; cause: PaypalCapturePermanentCause }
  | { kind: "transient" };

async function resolveOrderForVerification(
  baseUrl: string,
  accessToken: string,
  paypalOrderId: string,
  orderId: number | string,
  expectedTotal: number,
  order: PaypalReconcileOrder,
  deadline: ReconcileDeadline
): Promise<ResolveOrderForVerificationResult> {
  const orderData = await getOrder(
    baseUrl,
    accessToken,
    paypalOrderId,
    deadline
  );
  if (!orderData) return { kind: "transient" };
  if (orderData.status === "COMPLETED") {
    return { kind: "order", order: orderData };
  }

  if (!approvedOrderMatches(orderData, order, expectedTotal)) {
    return { kind: "permanent", cause: "mismatch" };
  }

  const attempt = await captureOrder(
    baseUrl,
    accessToken,
    paypalOrderId,
    orderId,
    deadline
  );
  if (attempt.kind === "order") return { kind: "order", order: attempt.order };
  if (attempt.kind === "permanent") {
    return { kind: "permanent", cause: "declined" };
  }
  if (attempt.kind === "already-captured") {
    const refreshed = await getOrder(
      baseUrl,
      accessToken,
      paypalOrderId,
      deadline
    );
    if (!refreshed) return { kind: "transient" };
    return { kind: "order", order: refreshed };
  }
  return { kind: "transient" };
}

/**
 * Capture (when needed) and verify a PayPal Order against the server order
 * without marking anything paid. Shared by the return-trip reconciliation and
 * the `CHECKOUT.ORDER.APPROVED` webhook resolver. Never throws; `{ ok: false,
 * reason: "permanent", cause }` distinguishes a pre-capture
 * amount/currency/identity or non-approved-order mismatch (`mismatch`) from a
 * permanent 4xx capture decline (`declined`), and `{ ok: false, reason:
 * "transient" }` covers missing config, network/timeout/5xx/429, or
 * post-capture verification failures.
 */
export async function captureAndVerifyPaypalOrder(
  order: PaypalReconcileOrder,
  paypalOrderId: string | null | undefined,
  timeoutMs: number = PAYPAL_RECONCILE_TIMEOUT_MS
): Promise<PaypalCaptureResult> {
  const credentials: PaypalCredentials | null = paypalCredentials();
  const trimmedOrderId =
    typeof paypalOrderId === "string" ? paypalOrderId.trim() : "";
  const expectedTotal = order.totals?.total;
  if (!credentials || trimmedOrderId === "") {
    return { ok: false, reason: "transient" };
  }
  if (typeof expectedTotal !== "number" || !Number.isFinite(expectedTotal)) {
    return { ok: false, reason: "transient" };
  }

  const baseUrl = paypalApiBase();
  const deadline = makeDeadline(timeoutMs);
  try {
    const tokenBudget = deadline.remaining();
    if (tokenBudget <= 0) return { ok: false, reason: "transient" };
    const accessToken = await fetchPaypalAccessToken(credentials, {
      baseUrl,
      timeoutMs: tokenBudget,
    });
    if (!accessToken) return { ok: false, reason: "transient" };

    const resolved = await resolveOrderForVerification(
      baseUrl,
      accessToken,
      trimmedOrderId,
      order.id,
      expectedTotal,
      order,
      deadline
    );
    if (resolved.kind === "permanent") {
      return { ok: false, reason: "permanent", cause: resolved.cause };
    }
    if (resolved.kind === "transient") {
      return { ok: false, reason: "transient" };
    }

    const verified = verifiedCapture(resolved.order, order, expectedTotal);
    if (!verified) return { ok: false, reason: "transient" };

    return { ok: true, reference: verified.captureId, gross: verified.gross };
  } catch {
    return { ok: false, reason: "transient" };
  }
}

async function recordReturnTripDecline(
  order: PaypalReconcileOrder,
  paypalOrderId: string | null | undefined
): Promise<void> {
  const trimmedOrderId =
    typeof paypalOrderId === "string" ? paypalOrderId.trim() : "";
  if (trimmedOrderId === "") return;
  const total = order.totals?.total;
  try {
    await recordPaymentEvent({
      provider: PAYPAL_PROVIDER_ID,
      eventId: `paypal-return-capture-declined:${order.id}:${trimmedOrderId}`,
      type: "failed",
      orderId: order.id,
      reference: trimmedOrderId,
      gross:
        typeof total === "number" && Number.isFinite(total) ? total : null,
      currency: PAYPAL_ORDER_CURRENCY,
      outcome: "failed",
      status: "recorded",
    });
  } catch {
    return;
  }
}

export async function reconcilePaypalOrder(
  order: PaypalReconcileOrder,
  paypalOrderId: string | null | undefined,
  timeoutMs: number = PAYPAL_RECONCILE_TIMEOUT_MS
): Promise<PaypalReconcileResult> {
  const captured = await captureAndVerifyPaypalOrder(
    order,
    paypalOrderId,
    timeoutMs
  );
  if (!captured.ok) {
    if (captured.reason === "permanent" && captured.cause === "declined") {
      await recordReturnTripDecline(order, paypalOrderId);
    }
    return "pending";
  }
  try {
    const result = await markOrderPaid(order.id, {
      provider: PAYPAL_PROVIDER_ID,
      reference: captured.reference,
      gross: captured.gross,
      currency: PAYPAL_ORDER_CURRENCY,
    });
    return result.ok ? "paid" : "pending";
  } catch {
    return "pending";
  }
}
