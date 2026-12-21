/**
 * DB-backed pending-upload records for the unauthenticated storefront artwork
 * upload flow.
 *
 * `init` creates a `pending` record keyed by the storage key it just minted,
 * `finalize` promotes it to `ready` once the object is verified and recorded,
 * and the quota counts only non-expired `pending` records per client. Because
 * these records live in Postgres (not a process-local Map), `init`, `finalize`,
 * and the sweep all see the same state across serverless instances.
 *
 * The sweep deletes only expired `pending` records — a `ready` record means the
 * upload was finalized, so its stored object is never swept.
 */

import { getPayload } from "payload";
import config from "../../payload.config";
import { resolvePendingUploadConfig } from "./upload-limits";

export type ReservePendingUploadResult =
  | { allowed: true }
  | { allowed: false; retryAfterSeconds: number };

/** Cap the number of expired pending rows a single sweep pass will delete. */
export const MAX_SWEEP_DELETIONS = 1000;

function toIso(epochMs: number): string {
  return new Date(epochMs).toISOString();
}

/**
 * Reserve one pending-upload slot for `clientKey` keyed by `storageKey`,
 * rejecting (with the seconds until the client's earliest active reservation
 * lapses) when the client is already at the configured cap. Throws when the
 * database is unreachable so the caller can fail closed.
 */
export async function reservePendingUpload(
  clientKey: string,
  storageKey: string,
  expiresAt: number,
  now: number = Date.now()
): Promise<ReservePendingUploadResult> {
  const { max } = resolvePendingUploadConfig();
  const payload = await getPayload({ config });
  const active = await payload.find({
    collection: "pending-uploads",
    where: {
      and: [
        { clientKey: { equals: clientKey } },
        { status: { equals: "pending" } },
        { expiresAt: { greater_than: toIso(now) } },
      ],
    },
    sort: "expiresAt",
    limit: max,
    depth: 0,
    overrideAccess: true,
  });

  if (active.docs.length >= max) {
    const soonest = Date.parse(active.docs[0].expiresAt);
    const retryAfterSeconds = Number.isFinite(soonest)
      ? Math.max(1, Math.ceil((soonest - now) / 1000))
      : 1;
    return { allowed: false, retryAfterSeconds };
  }

  await payload.create({
    collection: "pending-uploads",
    data: {
      storageKey,
      clientKey,
      expiresAt: toIso(expiresAt),
      status: "pending",
    },
    overrideAccess: true,
  });

  return { allowed: true };
}

/**
 * Mark a pending upload as `ready` once its object is verified. Called before
 * the print-file record is written so a finalize that fails partway never
 * leaves a `pending` row pointing at a finalized object for the sweep to delete.
 */
export async function promotePendingUpload(storageKey: string): Promise<void> {
  const payload = await getPayload({ config });
  await payload.update({
    collection: "pending-uploads",
    where: { storageKey: { equals: storageKey } },
    data: { status: "ready" },
    overrideAccess: true,
  });
}

export type PendingUploadStatus = "pending" | "ready" | "absent";

/** Current status of a pending-upload record, or "absent" when none exists. */
export async function getPendingUploadStatus(
  storageKey: string
): Promise<PendingUploadStatus> {
  const payload = await getPayload({ config });
  const found = await payload.find({
    collection: "pending-uploads",
    where: { storageKey: { equals: storageKey } },
    limit: 1,
    depth: 0,
    overrideAccess: true,
  });
  const doc = found.docs[0];
  if (!doc) return "absent";
  return doc.status === "ready" ? "ready" : "pending";
}

/** Roll a promoted upload back to `pending` so the sweep can reclaim it. */
export async function demotePendingUpload(storageKey: string): Promise<void> {
  const payload = await getPayload({ config });
  await payload.update({
    collection: "pending-uploads",
    where: { storageKey: { equals: storageKey } },
    data: { status: "pending" },
    overrideAccess: true,
  });
}

/** Remove a pending-upload record (used by finalize's rejection paths). */
export async function releasePendingUpload(storageKey: string): Promise<void> {
  const payload = await getPayload({ config });
  await payload.delete({
    collection: "pending-uploads",
    where: { storageKey: { equals: storageKey } },
    overrideAccess: true,
  });
}

/** Keys of expired `pending` records (the sweep deletes these + their objects). */
export async function findExpiredPendingUploadKeys(
  now: number = Date.now(),
  limit: number = MAX_SWEEP_DELETIONS
): Promise<string[]> {
  const payload = await getPayload({ config });
  const expired = await payload.find({
    collection: "pending-uploads",
    where: {
      and: [
        { status: { equals: "pending" } },
        { expiresAt: { less_than_equal: toIso(now) } },
      ],
    },
    limit,
    depth: 0,
    overrideAccess: true,
  });
  return expired.docs.map((doc) => doc.storageKey);
}

/** Delete pending-upload records by storage key. */
export async function deletePendingUploadRows(keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  const payload = await getPayload({ config });
  await payload.delete({
    collection: "pending-uploads",
    where: { storageKey: { in: keys } },
    overrideAccess: true,
  });
}
