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
  type RateLimitResult,
  createConfiguredLimiter,
  resolveRateLimitConfig,
} from "./rate-limit";

const priceLimiter = createConfiguredLimiter(() => resolveRateLimitConfig());

export function checkStorefrontPriceRateLimit(
  clientKey: string,
  now: number = Date.now()
): RateLimitResult {
  return priceLimiter.check(clientKey, now);
}

/** Drop the module-level limiter so each test starts with empty windows. */
export function resetStorefrontPriceRateLimit(): void {
  priceLimiter.reset();
}
