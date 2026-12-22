import { getPayload } from "payload";
import config from "../../../payload.config";

/**
 * Persisted webhook dedupe (see `src/collections/PaymentEvents.ts`).
 *
 * The first write for a `(provider, eventId)` records the event; a replay hits
 * the composite unique index and is reported as `isNew: false`. Writes go
 * through the local API with `overrideAccess: true` because webhooks are
 * unauthenticated and the collection is operator-only read.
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
    if (isUniqueViolation(error)) {
      // Already recorded — a replayed webhook.
      return { isNew: false };
    }
    throw error;
  }
}

function isUniqueViolation(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /duplicate key|unique constraint|already exists/i.test(message);
}
