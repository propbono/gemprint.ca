import { markOrderPaid } from "./mark-order-paid";
import { recordPaymentEvent } from "./payment-events";
import { getPaymentProvider } from "./registry";
import type { NormalizedPaymentEvent } from "./types";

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
  request: Request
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
    event = await provider.verifyAndParseWebhook(request);
  } catch {
    return { status: 400, error: "invalid webhook signature" };
  }

  if (!event) {
    return { status: 400, error: "invalid webhook signature" };
  }

  // Dedupe by (provider, eventId). The first write claims the event; a replay
  // hits the composite unique index and is treated as already seen, so a
  // provider retry can never mark the order paid twice.
  const recorded = await recordPaymentEvent({
    provider: event.provider,
    eventId: event.eventId,
    type: event.rawType ?? event.outcome,
    orderId: event.orderId ?? null,
  });
  if (!recorded.isNew) {
    return { status: 200 };
  }

  // Only a confirmed payment advances the order. Failed / refunded / ignored
  // outcomes are recorded for the audit trail but take no action.
  if (event.outcome !== "paid") {
    return { status: 200 };
  }

  if (event.orderId == null || event.orderId === "") {
    // A paid event with no order id cannot be matched; still 200 so the
    // provider stops retrying, and the event is on record for the operator.
    return { status: 200 };
  }

  const result = await markOrderPaid(event.orderId, {
    provider: event.provider,
    reference: event.reference,
    gross: event.gross,
    fee: event.fee,
  });

  if (!result.ok) {
    // Missing/unmatched order: 500 so the provider retries rather than
    // silently dropping a payment we could not apply.
    return { status: 500, error: result.error };
  }

  return { status: 200 };
}
