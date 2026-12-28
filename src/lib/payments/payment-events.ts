import { getPayload, type Payload } from "payload";
import config from "../../../payload.config";
import type { PaymentOutcome } from "./types";

/**
 * Persisted webhook dedupe (see `src/collections/PaymentEvents.ts`).
 *
 * `recordPaymentEvent` claims the `(provider, eventId)` row BEFORE the caller
 * applies the outcome: the first insert wins the claim, and a concurrent or
 * replayed delivery hits the composite unique index and is reported with its
 * persisted status before any side effect. A claimed row whose apply never
 * committed is re-attempted by the duplicate path; `markPaymentEventApplied`
 * records the terminal `applied` state once the order mutation commits.
 * Non-paid outcomes are written with the terminal `recorded` status instead
 * and never transition to `applied`; they carry the audit columns (`outcome`,
 * `reference`, `gross`, `currency`) without mutating the order.
 *
 * Writes go through the local API with `overrideAccess: true` because webhooks
 * are unauthenticated and the collection is operator-only read.
 */

export type PaymentEventStatus = "claimed" | "applied" | "recorded";

export type RecordPaymentEventInput = {
  provider: string;
  eventId: string;
  type?: string | null;
  orderId?: string | number | null;
  reference?: string | null;
  gross?: number | null;
  currency?: string | null;
  outcome?: PaymentOutcome | null;
  status?: PaymentEventStatus;
};

export type RecordPaymentEventResult =
  | { isNew: true; id: number }
  | { isNew: false; id: number; status: PaymentEventStatus };

export async function recordPaymentEvent(
  input: RecordPaymentEventInput
): Promise<RecordPaymentEventResult> {
  const payload = await getPayload({ config });
  try {
    const created = await payload.create({
      collection: "payment-events",
      overrideAccess: true,
      data: {
        provider: input.provider,
        eventId: input.eventId,
        type: input.type ?? null,
        orderId: input.orderId != null ? String(input.orderId) : null,
        reference: input.reference ?? null,
        gross:
          typeof input.gross === "number" && Number.isFinite(input.gross)
            ? input.gross
            : null,
        currency: input.currency ?? null,
        outcome: input.outcome ?? null,
        receivedAt: new Date().toISOString(),
        status: input.status ?? "claimed",
      },
    });
    return { isNew: true, id: created.id };
  } catch (error) {
    // A failed insert is a duplicate only when a row for the same
    // `(provider, eventId)` already exists. Verifying the row directly is the
    // reliable signal — it does not depend on the database error text or the
    // error's shape (which varies across drivers and Payload versions).
    const existing = await paymentEventRow(
      payload,
      input.provider,
      input.eventId
    );
    if (existing) {
      return { isNew: false, id: existing.id, status: existing.status };
    }
    throw error;
  }
}

/**
 * Record the terminal `applied` state after the order mutation commits.
 */
export async function markPaymentEventApplied(id: number): Promise<void> {
  const payload = await getPayload({ config });
  await payload.update({
    collection: "payment-events",
    id,
    overrideAccess: true,
    data: { status: "applied" },
  });
}

async function paymentEventRow(
  payload: Payload,
  provider: string,
  eventId: string
): Promise<{ id: number; status: PaymentEventStatus } | null> {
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
  if (docs.length === 0) return null;
  return { id: docs[0].id, status: docs[0].status };
}
