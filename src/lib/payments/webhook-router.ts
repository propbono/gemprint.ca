import { markOrderPaid } from "./mark-order-paid";
import {
  markPaymentEventApplied,
  recordPaymentEvent,
  type RecordPaymentEventResult,
} from "./payment-events";
import { getPaymentProvider } from "./registry";
import type { NormalizedPaymentEvent, PaymentProvider } from "./types";

/**
 * Shared webhook dispatcher for `POST /api/payments/webhook/[provider]`.
 *
 * Resolves the provider from the registry, verifies + reduces the event, then
 * claims the `(provider, eventId)` dedupe row BEFORE applying a `paid` outcome
 * so a concurrent or replayed delivery is detected before any side effect. An
 * already-applied duplicate answers 200 without applying; a claimed-but-
 * unapplied duplicate re-attempts the apply, and a retryable apply failure
 * answers 500 so the provider's redelivery retries instead of being dropped as
 * already seen. Non-paid outcomes are recorded terminal (`recorded`) with the
 * audit columns without mutating the order.
 * Unknown/disabled provider → 404, unverifiable event → 400, success
 * (including replays and already-paid orders) → 200.
 */

export type WebhookHandleResult =
  | { status: 200 }
  | { status: 400; error: string }
  | { status: 404; error: string }
  | { status: 500; error: string };

export async function handlePaymentWebhook(
  providerId: string,
  request: Request,
  rawBody: string
): Promise<WebhookHandleResult> {
  const provider = getPaymentProvider(providerId);
  if (!provider) {
    return { status: 404, error: "unknown payment provider" };
  }
  if (!provider.enabled()) {
    return { status: 404, error: "payment provider is not enabled" };
  }
  if (provider.mode !== "automatic" || !provider.verifyAndParseWebhook) {
    return { status: 404, error: "payment provider does not accept webhooks" };
  }

  const event = await verifyWebhookEvent(provider, request, rawBody);
  if (!event) {
    return { status: 400, error: "invalid webhook signature" };
  }

  // Provider-specific follow-up after verification (e.g. PayPal's
  // `CHECKOUT.ORDER.APPROVED` triggers a server-side capture). A throw means a
  // retryable failure: answer 500 and record nothing so the provider redelivers.
  const resolved = await resolveVerifiedEvent(provider, event);
  if (!resolved) {
    return { status: 500, error: "payment webhook could not be applied" };
  }

  // The audit type is the raw provider event type, falling back to the
  // normalized outcome. A `(duplicate)` delivery never writes a second row
  // (the unique claim below short-circuits it), so the type stays the delivery
  // result rather than being suffixed when the order was already paid.
  const type = resolved.rawType ?? resolved.outcome;

  if (resolved.outcome === "paid") {
    return handlePaidOutcome(resolved, type);
  }

  return recordNonPaidEvent(resolved, type);
}

/** Verify the signature and reduce the event; `null` means unverifiable. */
async function verifyWebhookEvent(
  provider: PaymentProvider,
  request: Request,
  rawBody: string
): Promise<NormalizedPaymentEvent | null> {
  try {
    // A `Request` body can only be read once, so the route reads it and passes
    // it through (Stripe signs the raw bytes; re-reading `request.text()` here
    // would throw on an already-consumed body).
    return (await provider.verifyAndParseWebhook?.(request, rawBody)) ?? null;
  } catch {
    return null;
  }
}

/**
 * Run the provider's optional post-verification resolver; `null` means it
 * failed in a retryable way (router answers 500 without recording the event).
 */
async function resolveVerifiedEvent(
  provider: PaymentProvider,
  event: NormalizedPaymentEvent
): Promise<NormalizedPaymentEvent | null> {
  if (!provider.resolveWebhookEvent) return event;
  try {
    return await provider.resolveWebhookEvent(event);
  } catch {
    return null;
  }
}

/**
 * Claim the `(provider, eventId)` row before applying a `paid` outcome. A
 * duplicate whose apply never committed is re-attempted; an applied duplicate
 * is a no-op; a retryable apply failure answers 500 so the provider redelivers.
 */
async function handlePaidOutcome(
  event: NormalizedPaymentEvent,
  type: string
): Promise<WebhookHandleResult> {
  // A paid event must carry both an order id and a reconcilable gross amount;
  // validate these before claiming so a malformed event never touches the
  // dedupe store and returns 500 so the provider retries.
  if (event.orderId == null || event.orderId === "") {
    return { status: 500, error: "paid event is missing an order id" };
  }
  if (typeof event.gross !== "number" || !Number.isFinite(event.gross)) {
    return {
      status: 500,
      error: "paid event is missing a reconcilable gross amount",
    };
  }
  const orderId = event.orderId;

  let claimed: RecordPaymentEventResult;
  try {
    claimed = await recordPaymentEvent({
      ...auditFields(event),
      type,
      orderId: orderId ?? null,
    });
  } catch {
    return { status: 500, error: "payment webhook could not be applied" };
  }
  if (!claimed.isNew && claimed.status === "applied") {
    // Already applied — a concurrent or replayed delivery. Do not mutate.
    return { status: 200 };
  }

  const applied = await applyPaidOutcome(orderId, event);
  if (!applied.ok) {
    return { status: 500, error: applied.error };
  }

  try {
    await markPaymentEventApplied(claimed.id);
  } catch {
    return { status: 500, error: "payment webhook could not be applied" };
  }

  return { status: 200 };
}

/**
 * Record a non-paid outcome for the audit trail; it mutates nothing. The row
 * is written with the terminal `recorded` status (never `applied` — no order
 * mutation happened), so a replay is answered 200 without marking anything
 * applied; a failed write answers 500 so the provider redelivers.
 */
async function recordNonPaidEvent(
  event: NormalizedPaymentEvent,
  type: string
): Promise<WebhookHandleResult> {
  try {
    await recordPaymentEvent({
      ...auditFields(event),
      type,
      orderId: event.orderId ?? null,
      status: "recorded",
    });
  } catch {
    return { status: 500, error: "payment webhook could not be applied" };
  }

  return { status: 200 };
}

/** Provider-neutral audit columns persisted with every payment-event row. */
function auditFields(event: NormalizedPaymentEvent) {
  return {
    provider: event.provider,
    eventId: event.eventId,
    reference: event.reference ?? null,
    gross:
      typeof event.gross === "number" && Number.isFinite(event.gross)
        ? event.gross
        : null,
    currency: event.currency ?? null,
    outcome: event.outcome,
  };
}

/**
 * Apply a validated `paid` webhook outcome to the order, returning 500-able
 * errors rather than the router's full response shape.
 */
async function applyPaidOutcome(
  orderId: string | number,
  event: NormalizedPaymentEvent
): Promise<{ ok: true } | { ok: false; error: string }> {
  const result = await markOrderPaid(orderId, {
    provider: event.provider,
    reference: event.reference,
    gross: event.gross,
    fee: event.fee,
    currency: event.currency,
  });

  if (!result.ok) {
    return { ok: false, error: result.error };
  }

  return { ok: true };
}
