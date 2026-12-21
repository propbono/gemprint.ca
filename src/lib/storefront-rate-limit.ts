/**
 * Per-instance rate-limit state for `POST /api/storefront/price`.
 *
 * The limiter lives at module scope so counters survive across requests handled
 * by the same serverless instance (see `rate-limit.ts` for the per-instance
 * limitation). The config is re-read on each request so an env override — or a
 * test changing the limit — takes effect without restarting the process, and the
 * limiter is rebuilt when the config changes.
 */

import {
  createRateLimiter,
  resolveRateLimitConfig,
  type RateLimitConfig,
  type RateLimitResult,
  type RateLimiter,
} from "./rate-limit";

let limiter: RateLimiter | null = null;
let limiterSignature = "";

function signatureOf(config: RateLimitConfig): string {
  return `${config.limit}:${config.windowMs}`;
}

export function checkStorefrontPriceRateLimit(
  clientKey: string,
  now: number = Date.now()
): RateLimitResult {
  const config = resolveRateLimitConfig();
  const signature = signatureOf(config);
  if (!limiter || limiterSignature !== signature) {
    limiter = createRateLimiter(config);
    limiterSignature = signature;
  }
  return limiter.check(clientKey, now);
}

/** Drop the module-level limiter so each test starts with empty windows. */
export function resetStorefrontPriceRateLimit(): void {
  limiter = null;
  limiterSignature = "";
}
