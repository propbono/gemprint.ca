import { getPayload, type Payload } from "payload";
import config from "../../../payload.config";

/**
 * Persisted webhook dedupe (see `src/collections/PaymentEvents.ts`).
 *
 * `recordPaymentEvent` claims the `(provider, eventId)` row BEFORE the caller
 * applies the outcome: the first insert wins the claim, and a concurrent or
 * replayed delivery hits the composite unique index and is reported as
 * `isNew: false` before any side effect. A retryable apply failure releases
 * the claim via `releasePaymentEvent` so the provider's redelivery re-claims
 * and re-attempts instead of being dropped as already seen.
 *
 * Writes go through the local API with `overrideAccess: true` because webhooks
 * are unauthenticated and the collection is operator-only read.
 */

export type RecordPaymentEventInput = {
  provider: string;
  eventId: string;
  type?: string | null;
  orderId?: string | number | null;
};

export type RecordPaymentEventResult = { isNew: true } | { isNew: false };

export async function recordPaymentEvent(
  input: RecordPaymentEventInput
): Promise<RecordPaymentEventResult> {
  const payload = await getPayload({ config });
  try {
    await payload.create({
      collection: "payment-events",
      overrideAccess: true,
      data: {
        provider: input.provider,
        eventId: input.eventId,
        type: input.type ?? null,
        orderId: input.orderId != null ? String(input.orderId) : null,
        receivedAt: new Date().toISOString(),
      },
    });
    return { isNew: true };
  } catch (error) {
    // A failed insert is a duplicate only when a row for the same
    // `(provider, eventId)` already exists. Verifying the row directly is the
    // reliable signal — it does not depend on the database error text or the
    // error's shape (which varies across drivers and Payload versions).
    if (await paymentEventExists(payload, input.provider, input.eventId)) {
      return { isNew: false };
    }
    throw error;
  }
}

/**
 * Best-effort release of a claim after a retryable apply failure, so the
 * provider's redelivery re-claims and re-attempts rather than being dropped.
 */
export async function releasePaymentEvent(
  provider: string,
  eventId: string
): Promise<void> {
  const payload = await getPayload({ config });
  await payload.delete({
    collection: "payment-events",
    overrideAccess: true,
    where: {
      provider: { equals: provider },
      eventId: { equals: eventId },
    },
  });
}

async function paymentEventExists(
  payload: Payload,
  provider: string,
  eventId: string
): Promise<boolean> {
  const { docs } = await payload.find({
    collection: "payment-events",
    overrideAccess: true,
    where: {
      provider: { equals: provider },
      eventId: { equals: eventId },
    },
    limit: 1,
    depth: 0,
  });
  return docs.length > 0;
}
