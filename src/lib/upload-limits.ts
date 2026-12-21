/**
 * Abuse controls for the unauthenticated storefront artwork upload flow
 * (`POST /api/storefront/uploads/init` and `.../finalize`).
 *
 * Two layers, both in-memory and therefore **per serverless instance** (see
 * `rate-limit.ts` for the accepted limitation — no shared store is provisioned):
 *
 *  - A per-client-IP fixed-window rate limit on each endpoint: `init` mints
 *    presigned PUT URLs (each of which can park a 64 MB object in the private
 *    bucket), `finalize` verifies + records print files. Excess requests get
 *    429 + `Retry-After`.
 *  - A pending-upload quota: an `init` reserves one slot for the client IP until
 *    that storage key is finalized or the reservation's TTL lapses (the
 *    presigned PUT URL itself expires after 10 minutes; the slot lives a little
 *    longer so a slow finalize still resolves). A client cannot pile up
 *    unbounded never-finalized objects by looping on `init`; over the cap is
 *    also 429 + `Retry-After`.
 *
 * Both layers are bounded (key cap + TTL pruning) so hostile traffic cannot
 * grow memory without limit, and all limits are env-overridable with defaults
 * tuned for a low-traffic storefront.
 */

import {
  type RateLimitResult,
  createConfiguredLimiter,
  parsePositiveInt,
  resolveEndpointRateLimitConfig,
} from "./rate-limit";

/** 20 `init` requests per IP per hour. */
export const DEFAULT_UPLOAD_INIT_RATE_LIMIT_MAX = 20;
/** 40 `finalize` requests per IP per hour (roughly two per possible init). */
export const DEFAULT_UPLOAD_FINALIZE_RATE_LIMIT_MAX = 40;
export const DEFAULT_UPLOAD_RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;
/** At most this many never-finalized uploads outstanding per IP. */
export const DEFAULT_PENDING_UPLOAD_MAX = 10;
/** Longer than the 10-minute presigned PUT expiry, so a slow finalize fits. */
export const DEFAULT_PENDING_UPLOAD_TTL_MS = 15 * 60 * 1000;
/** Hard cap on tracked pending uploads across all clients. */
export const DEFAULT_PENDING_UPLOAD_MAX_KEYS = 5000;

export type UploadRateLimitConfig = {
  initLimit: number;
  finalizeLimit: number;
  windowMs: number;
  pendingMax: number;
  pendingTtlMs: number;
};

export type PendingUploadResult =
  | { allowed: true }
  | { allowed: false; retryAfterSeconds: number };

export function resolveUploadInitRateLimitConfig(
  env: Record<string, string | undefined> = process.env
) {
  return resolveEndpointRateLimitConfig(
    env,
    {
      maxVar: "STOREFRONT_UPLOAD_INIT_RATE_LIMIT_MAX",
      windowVar: "STOREFRONT_UPLOAD_INIT_RATE_LIMIT_WINDOW_MS",
    },
    {
      limit: DEFAULT_UPLOAD_INIT_RATE_LIMIT_MAX,
      windowMs: DEFAULT_UPLOAD_RATE_LIMIT_WINDOW_MS,
    }
  );
}

export function resolveUploadFinalizeRateLimitConfig(
  env: Record<string, string | undefined> = process.env
) {
  return resolveEndpointRateLimitConfig(
    env,
    {
      maxVar: "STOREFRONT_UPLOAD_FINALIZE_RATE_LIMIT_MAX",
      windowVar: "STOREFRONT_UPLOAD_FINALIZE_RATE_LIMIT_WINDOW_MS",
    },
    {
      limit: DEFAULT_UPLOAD_FINALIZE_RATE_LIMIT_MAX,
      windowMs: DEFAULT_UPLOAD_RATE_LIMIT_WINDOW_MS,
    }
  );
}

export function resolvePendingUploadConfig(
  env: Record<string, string | undefined> = process.env
): { max: number; ttlMs: number } {
  return {
    max: parsePositiveInt(
      env.STOREFRONT_UPLOAD_PENDING_MAX,
      DEFAULT_PENDING_UPLOAD_MAX
    ),
    ttlMs: parsePositiveInt(
      env.STOREFRONT_UPLOAD_PENDING_TTL_MS,
      DEFAULT_PENDING_UPLOAD_TTL_MS
    ),
  };
}

const initLimiter = createConfiguredLimiter(() =>
  resolveUploadInitRateLimitConfig()
);
const finalizeLimiter = createConfiguredLimiter(() =>
  resolveUploadFinalizeRateLimitConfig()
);

/** Count one `init` request for `clientKey`; see `rate-limit.ts`. */
export function checkUploadInitRateLimit(
  clientKey: string,
  now: number = Date.now()
): RateLimitResult {
  return initLimiter.check(clientKey, now);
}

/** Count one `finalize` request for `clientKey`; see `rate-limit.ts`. */
export function checkUploadFinalizeRateLimit(
  clientKey: string,
  now: number = Date.now()
): RateLimitResult {
  return finalizeLimiter.check(clientKey, now);
}

type PendingEntry = {
  clientKey: string;
  expiresAt: number;
};

/** Best-effort removal of a stored object for an abandoned reservation. */
export type PendingUploadDeleter = (storageKey: string) => void;

/** Storage key → reservation. Map insertion order is used for oldest eviction. */
const pendingUploads = new Map<string, PendingEntry>();

function dropReservation(
  storageKey: string,
  deleter?: PendingUploadDeleter
): void {
  pendingUploads.delete(storageKey);
  if (!deleter) return;
  try {
    deleter(storageKey);
  } catch {
    // noop
  }
}

function prunePending(now: number, deleter?: PendingUploadDeleter): void {
  for (const [storageKey, entry] of pendingUploads) {
    if (entry.expiresAt <= now) {
      dropReservation(storageKey, deleter);
    }
  }
}

function expirePendingForClient(
  clientKey: string,
  now: number,
  deleter?: PendingUploadDeleter
): number[] {
  const expiries: number[] = [];
  for (const [storageKey, entry] of pendingUploads) {
    if (entry.expiresAt <= now) {
      dropReservation(storageKey, deleter);
    } else if (entry.clientKey === clientKey) {
      expiries.push(entry.expiresAt);
    }
  }
  return expiries;
}

/**
 * Reserve one pending-upload slot for `clientKey` (the client IP) keyed by the
 * storage key the pending `init` minted. Rejects with the seconds until the
 * client's earliest reservation lapses when the client is already at the cap.
 * `deleteStored` runs (best-effort) for reservations dropped by expiry or the
 * key-cap eviction so abandoned objects do not leak into storage.
 */
export function reservePendingUpload(
  clientKey: string,
  storageKey: string,
  now: number = Date.now(),
  deleteStored?: PendingUploadDeleter
): PendingUploadResult {
  const { max, ttlMs } = resolvePendingUploadConfig();
  const expiries = expirePendingForClient(clientKey, now, deleteStored);

  if (expiries.length >= max) {
    const soonest = Math.min(...expiries);
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((soonest - now) / 1000)),
    };
  }

  // Refresh recency so the key cap evicts the least-recently-seen reservations.
  pendingUploads.delete(storageKey);
  pendingUploads.set(storageKey, { clientKey, expiresAt: now + ttlMs });

  if (pendingUploads.size > DEFAULT_PENDING_UPLOAD_MAX_KEYS) {
    prunePending(now, deleteStored);
    while (pendingUploads.size > DEFAULT_PENDING_UPLOAD_MAX_KEYS) {
      const oldest = pendingUploads.keys().next().value;
      if (oldest === undefined) break;
      dropReservation(oldest, deleteStored);
    }
  }

  return { allowed: true };
}

/** Release the reservation for `storageKey` once a finalize attempt resolves. */
export function releasePendingUpload(storageKey: string): void {
  pendingUploads.delete(storageKey);
}

export type PendingUploadState = "active" | "expired" | "unknown";

/**
 * Whether a storage key still has a live reservation. An expired reservation is
 * dropped here; `unknown` means the key was never reserved (or was already
 * released after a prior finalize).
 */
export function checkPendingUpload(
  storageKey: string,
  now: number = Date.now()
): PendingUploadState {
  const entry = pendingUploads.get(storageKey);
  if (!entry) return "unknown";
  if (entry.expiresAt <= now) {
    pendingUploads.delete(storageKey);
    return "expired";
  }
  return "active";
}

/** Clear both limiters and all pending reservations (used by tests). */
export function resetUploadLimits(): void {
  initLimiter.reset();
  finalizeLimiter.reset();
  pendingUploads.clear();
}
