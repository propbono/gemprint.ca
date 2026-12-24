import type { Payload } from "payload";
import { sanitizeEmailError } from "./resend-client";
import type { EmailType } from "./types";

/**
 * Claim-then-send idempotency log (see `src/collections/EmailLog.ts`).
 *
 * Mirrors the `payment-events` claim pattern: the row is inserted BEFORE the
 * send, and the unique index on `key` (`order:<orderId>:<emailType>`) is the
 * boundary. A duplicate insert means another attempt already claimed this
 * email, so the caller sends nothing (at-most-once for automatic sends; an
 * operator resend is the explicit recovery path).
 *
 * Writes use the local API with `overrideAccess: true` because the collection
 * is operator-only read and has no public create/update.
 */

export function emailLogKey(orderId: number | string, type: EmailType): string {
  return `order:${orderId}:${type}`;
}

export type ClaimEmailInput = {
  key: string;
  order?: number | string | null;
  type: EmailType;
  recipient?: string | null;
  subject?: string | null;
};

export type ClaimEmailResult =
  | { claimed: true; id: number | string }
  | { claimed: false; duplicate: true };

/**
 * Insert a `pending` row for `key`. Returns `{ claimed: false, duplicate: true }`
 * when the unique key is already taken; any other DB error is thrown so the
 * caller can log it (the notifier catches everything).
 */
export function orderIdForRelation(
  value: number | string | null | undefined
): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

export async function claimEmail(
  payload: Payload,
  input: ClaimEmailInput
): Promise<ClaimEmailResult> {
  try {
    const created = await payload.create({
      collection: "email-log",
      overrideAccess: true,
      data: {
        key: input.key,
        order: orderIdForRelation(input.order),
        type: input.type,
        recipient: input.recipient ?? null,
        subject: input.subject ?? null,
        status: "pending",
        attempts: 1,
      },
    });
    return { claimed: true, id: created.id };
  } catch (error) {
    if (isUniqueViolation(error)) {
      return { claimed: false, duplicate: true };
    }
    throw error;
  }
}

export async function markSent(
  payload: Payload,
  id: number | string,
  providerId?: string | null
): Promise<void> {
  await payload.update({
    collection: "email-log",
    id,
    overrideAccess: true,
    data: {
      status: "sent",
      providerId: providerId ?? null,
      error: null,
      sentAt: new Date().toISOString(),
    },
  });
}

export async function markFailed(
  payload: Payload,
  id: number | string,
  error: string
): Promise<void> {
  await payload.update({
    collection: "email-log",
    id,
    overrideAccess: true,
    data: {
      status: "failed",
      error: sanitizeEmailError(error),
    },
  });
}

export async function markSkipped(
  payload: Payload,
  id: number | string,
  reason: string
): Promise<void> {
  await payload.update({
    collection: "email-log",
    id,
    overrideAccess: true,
    data: {
      status: "skipped",
      error: sanitizeEmailError(reason),
    },
  });
}

export function isUniqueViolation(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /duplicate key|unique constraint|already exists/i.test(message);
}
