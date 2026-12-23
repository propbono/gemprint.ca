/**
 * DB-backed pending-upload records for the storefront artwork upload flow and
 * the operator manual-order artwork upload flow.
 *
 * `init` creates a `pending` record keyed by the storage key it just minted,
 * `finalize` promotes it to `ready` once the object is verified and recorded,
 * and the quota counts only non-expired `pending` records per client key (the
 * storefront uses the client IP; the manual-order form uses `operator:<id>`).
 * Because these records live in Postgres (not a process-local Map), `init`,
 * `finalize`, and the sweep all see the same state across serverless
 * instances.
 *
 * The sweep deletes only expired `pending` records — a `ready` record means the
 * upload was finalized, so its stored object is never swept.
 */

import { type Payload, getPayload } from "payload";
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

type AdvisoryPoolClient = {
  query(
    queryText: string,
    values?: unknown[]
  ): Promise<{ rows: Record<string, unknown>[] }>;
  release(): void;
};

type AdvisoryPool = {
  connect(): Promise<AdvisoryPoolClient>;
};

function advisoryPoolFrom(payload: Payload): AdvisoryPool | null {
  const db = payload.db as unknown as { pool?: AdvisoryPool };
  const pool = db.pool;
  return pool && typeof pool.connect === "function" ? pool : null;
}

async function reserveSlotAtomic(
  pool: AdvisoryPool,
  clientKey: string,
  storageKey: string,
  expiresAt: number,
  now: number,
  max: number
): Promise<ReservePendingUploadResult> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    try {
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
        [clientKey]
      );
      const result = await client.query(
        `SELECT count(*)::int AS active_count, min(expires_at) AS soonest
         FROM pending_uploads
         WHERE client_key = $1 AND status = 'pending' AND expires_at > $2`,
        [clientKey, toIso(now)]
      );
      const row = result.rows[0] ?? { active_count: 0, soonest: null };
      const activeCount = Number(row.active_count ?? 0);
      if (activeCount >= max) {
        const soonest = row.soonest;
        const soonestMs =
          soonest instanceof Date || typeof soonest === "string"
            ? new Date(soonest).getTime()
            : Number.NaN;
        const retryAfterSeconds = Number.isFinite(soonestMs)
          ? Math.max(1, Math.ceil((soonestMs - now) / 1000))
          : 1;
        await client.query("COMMIT");
        return { allowed: false, retryAfterSeconds };
      }
      await client.query(
        `INSERT INTO pending_uploads (storage_key, client_key, expires_at, status)
         VALUES ($1, $2, $3, 'pending')`,
        [storageKey, clientKey, toIso(expiresAt)]
      );
      await client.query("COMMIT");
      return { allowed: true };
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw err;
    }
  } finally {
    client.release();
  }
}

/**
 * Reserve one pending-upload slot for `clientKey` keyed by `storageKey`,
 * rejecting (with the seconds until the client's earliest active reservation
 * lapses) when the client is already at the configured cap. Throws when the
 * database is unreachable so the caller can fail closed.
 *
 * The quota check + insert run in a single transaction guarded by a Postgres
 * advisory lock keyed on the client, so concurrent `init` requests cannot all
 * pass the cap before any row commits.
 */
export async function reservePendingUpload(
  clientKey: string,
  storageKey: string,
  expiresAt: number,
  now: number = Date.now()
): Promise<ReservePendingUploadResult> {
  const { max } = resolvePendingUploadConfig();
  const payload = await getPayload({ config });
  const pool = advisoryPoolFrom(payload);
  if (!pool) {
    throw new Error("pending-upload reservation requires a Postgres pool");
  }
  return reserveSlotAtomic(pool, clientKey, storageKey, expiresAt, now, max);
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
