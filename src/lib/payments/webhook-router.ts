import { markOrderPaid } from "./mark-order-paid";
import { recordPaymentEvent } from "./payment-events";
import { getPaymentProvider } from "./registry";
import type { NormalizedPaymentEvent, PaymentProvider } from "./types";

/**
 * Shared webhook dispatcher for `POST /api/payments/webhook/[provider]`.
 *
 * Resolves the provider from the registry, verifies + reduces the event,
 * dedupes by `(provider, eventId)`, ignores non-paid outcomes, and calls
 * `markOrderPaid` for `paid` outcomes. Unknown/disabled provider → 404,
 * unverifiable event → 400, success (including replays) → 200.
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

  let event: NormalizedPaymentEvent | null;
  try {
    // A `Request` body can only be read once, so the route reads it and passes
    // it through (Stripe signs the raw bytes; re-reading `request.text()` here
    // would throw on an already-consumed body).
    event = await provider.verifyAndParseWebhook(request, rawBody);
  } catch {
    return { status: 400, error: "invalid webhook signature" };
  }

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
  event = resolved;

  let alreadyPaid = false;

  // A paid event must carry both an order id and a reconcilable gross amount;
  // anything else returns 500 so the provider retries rather than silently
  // dropping a payment we could not apply.
  if (event.outcome === "paid") {
    const applied = await applyPaidOutcome(event);
    if (!applied.ok) {
      return { status: 500, error: applied.error };
    }
    alreadyPaid = applied.alreadyPaid;
  }

  // Dedupe by (provider, eventId). A replay hits the composite unique index
  // and is treated as already seen.
  const recorded = await recordPaymentEvent({
    provider: event.provider,
    eventId: event.eventId,
    type: alreadyPaid
      ? `${event.rawType ?? event.outcome} (duplicate)`
      : (event.rawType ?? event.outcome),
    orderId: event.orderId ?? null,
  });
  if (!recorded.isNew) {
    return { status: 200 };
  }

  return { status: 200 };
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
 * Validate and apply a `paid` webhook outcome, returning 500-able errors rather
 * than the router's full response shape.
 */
async function applyPaidOutcome(
  event: NormalizedPaymentEvent
): Promise<{ ok: true; alreadyPaid: boolean } | { ok: false; error: string }> {
  if (event.orderId == null || event.orderId === "") {
    return { ok: false, error: "paid event is missing an order id" };
  }
  if (typeof event.gross !== "number" || !Number.isFinite(event.gross)) {
    return {
      ok: false,
      error: "paid event is missing a reconcilable gross amount",
    };
  }

  const result = await markOrderPaid(event.orderId, {
    provider: event.provider,
    reference: event.reference,
    gross: event.gross,
    fee: event.fee,
    currency: event.currency,
  });

  if (!result.ok) {
    return { ok: false, error: result.error };
  }

  return { ok: true, alreadyPaid: result.alreadyPaid };
}
