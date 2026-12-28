import type { Payload, PayloadRequest } from "payload";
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
 *
 * `req` (the caller's Payload request) MUST be forwarded when these writes run
 * inside a Payload hook: the hook executes inside the order update's
 * transaction, which holds a row lock on the order it is updating. Running the
 * `email-log` insert on a second connection makes its foreign-key check wait
 * on that lock while the transaction waits on the hook — a self-deadlock that
 * hangs the request until the serverless function times out. Joining the
 * caller's transaction (same connection) avoids the lock wait entirely and
 * commits the log row atomically with the change that triggered it.
 */

export type EmailLogRequest = Partial<PayloadRequest>;

/**
 * Raised when an email-log write fails while joining a caller-owned
 * transaction (the Payload local API rolls that transaction back on any
 * failed write), so the caller can fail loudly instead of reporting success
 * for a rolled-back change.
 */
export class EmailLogWriteError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause));
    this.name = "EmailLogWriteError";
    this.cause = cause;
  }
}

export function isEmailLogWriteError(
  error: unknown
): error is EmailLogWriteError {
  return error instanceof EmailLogWriteError;
}

/** Only attach `req` when the caller passed one (keeps the no-req path identical). */
function withReq(req?: EmailLogRequest): { req: EmailLogRequest } | null {
  return req ? { req } : null;
}

/** True when the write joins a transaction owned by someone else. */
function transactionScoped(req?: EmailLogRequest): boolean {
  return Boolean(req?.transactionID);
}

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

/**
 * Look for an already-claimed row without inserting one. Used inside a caller's
 * transaction, where a raised unique violation aborts the whole transaction.
 */
async function hasExistingClaim(
  payload: Payload,
  key: string,
  req?: EmailLogRequest
): Promise<boolean> {
  let existing: { docs?: unknown[] } | null | undefined;
  try {
    existing = await payload.find({
      collection: "email-log",
      where: { key: { equals: key } },
      limit: 1,
      depth: 0,
      overrideAccess: true,
      ...withReq(req),
    });
  } catch (error) {
    throw new EmailLogWriteError(error);
  }
  return (existing?.docs?.length ?? 0) > 0;
}

export async function claimEmail(
  payload: Payload,
  input: ClaimEmailInput,
  req?: EmailLogRequest
): Promise<ClaimEmailResult> {
  const scoped = transactionScoped(req);
  // Inside a caller's transaction a raised unique violation aborts the whole
  // transaction, so look for an existing claim first and return `duplicate`
  // without issuing an INSERT that could poison it.
  if (scoped && (await hasExistingClaim(payload, input.key, req))) {
    return { claimed: false, duplicate: true };
  }
  try {
    const created = await payload.create({
      collection: "email-log",
      overrideAccess: true,
      ...withReq(req),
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
      if (scoped) throw new EmailLogWriteError(error);
      return { claimed: false, duplicate: true };
    }
    if (scoped) throw new EmailLogWriteError(error);
    throw error;
  }
}

async function updateLog(
  payload: Payload,
  id: number | string,
  data: Record<string, unknown>,
  req?: EmailLogRequest
): Promise<void> {
  try {
    await payload.update({
      collection: "email-log",
      id,
      overrideAccess: true,
      ...withReq(req),
      data,
    });
  } catch (error) {
    if (transactionScoped(req)) throw new EmailLogWriteError(error);
    throw error;
  }
}

export async function markSent(
  payload: Payload,
  id: number | string,
  providerId?: string | null,
  req?: EmailLogRequest
): Promise<void> {
  await updateLog(
    payload,
    id,
    {
      status: "sent",
      providerId: providerId ?? null,
      error: null,
      sentAt: new Date().toISOString(),
    },
    req
  );
}

export async function markFailed(
  payload: Payload,
  id: number | string,
  error: string,
  req?: EmailLogRequest
): Promise<void> {
  await updateLog(
    payload,
    id,
    {
      status: "failed",
      error: sanitizeEmailError(error),
    },
    req
  );
}

export async function markSkipped(
  payload: Payload,
  id: number | string,
  reason: string,
  req?: EmailLogRequest
): Promise<void> {
  await updateLog(
    payload,
    id,
    {
      status: "skipped",
      error: sanitizeEmailError(reason),
    },
    req
  );
}

export function isUniqueViolation(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /duplicate key|unique constraint|already exists/i.test(message);
}
