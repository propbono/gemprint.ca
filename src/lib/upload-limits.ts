/**
 * Abuse controls for the unauthenticated storefront artwork upload flow
 * (`POST /api/storefront/uploads/init` and `.../finalize`).
 *
 *  - A per-client-IP fixed-window rate limit on each endpoint: `init` mints
 *    presigned PUT URLs (each of which can park a 64 MB object in the private
 *    bucket), `finalize` verifies + records print files. Excess requests get
 *    429 + `Retry-After`. As with `rate-limit.ts`, the limiter is in-memory and
 *    therefore **per serverless instance** — an accepted limitation for a
 *    low-traffic site with no shared store provisioned.
 *  - A pending-upload quota: `init` reserves a slot for the client IP until the
 *    storage key is finalized or the reservation lapses. Unlike the rate limit,
 *    the reservation is **DB-backed** (see `upload-pending.ts`) so the quota and
 *    the stale-object sweep agree across instances — the presigned PUT URL
 *    expires after 10 minutes, while the slot lives a little longer so a slow
 *    finalize still resolves.
 *
 * All knobs are env-overridable with defaults tuned for a low-traffic
 * storefront.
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

/** Clear both limiters (used by tests). */
export function resetUploadLimits(): void {
  initLimiter.reset();
  finalizeLimiter.reset();
}
