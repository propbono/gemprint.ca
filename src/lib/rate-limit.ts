/**
 * Per-client fixed-window rate limiter for the public storefront price endpoint.
 *
 * Limits are counted in memory, so they are enforced **per serverless instance**:
 * on Vercel every warm instance keeps its own counters and a caller can exceed
 * the configured limit by the number of instances it reaches. No shared store
 * (Upstash/Redis or similar) is provisioned in this deployment, so this is an
 * accepted limitation for a low-traffic site — the limiter's job is to stop one
 * client from hammering the endpoint (and SinaLite behind it) from an instance,
 * not to be a globally exact quota. If a shared store is ever provisioned, swap
 * the `Map` below for it without changing the callers.
 */

export const DEFAULT_RATE_LIMIT_MAX = 60;
export const DEFAULT_RATE_LIMIT_WINDOW_MS = 60_000;
/** Hard cap on tracked clients so hostile traffic cannot grow memory unbounded. */
export const DEFAULT_RATE_LIMIT_MAX_KEYS = 5000;
export const UNKNOWN_CLIENT_IP = "unknown";

const MAX_CLIENT_KEY_LENGTH = 64;
// Real IPv4/IPv6 addresses only — no ports, zones, or arbitrary hex/numeric
// strings that could be rotated to dodge the limit.
const IPV4_PATTERN =
  /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;
const IPV6_PATTERN =
  /^(?:(?:[0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|(?:[0-9a-fA-F]{1,4}:){1,7}:|(?:[0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|(?:[0-9a-fA-F]{1,4}:){1,5}(?::[0-9a-fA-F]{1,4}){1,2}|(?:[0-9a-fA-F]{1,4}:){1,4}(?::[0-9a-fA-F]{1,4}){1,3}|(?:[0-9a-fA-F]{1,4}:){1,3}(?::[0-9a-fA-F]{1,4}){1,4}|(?:[0-9a-fA-F]{1,4}:){1,2}(?::[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:(?:(?::[0-9a-fA-F]{1,4}){1,6})|:(?:(?::[0-9a-fA-F]{1,4}){1,7}|:))$/;

export type RateLimitConfig = {
  limit: number;
  windowMs: number;
};

export type RateLimitResult = {
  allowed: boolean;
  limit: number;
  remaining: number;
  /** Whole seconds until the current window resets; 0 when allowed. */
  retryAfterSeconds: number;
  resetAt: number;
};

type WindowEntry = {
  windowStart: number;
  count: number;
};

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.floor(parsed);
}

/**
 * The limiter defaults to 60 requests per minute per client IP; batch price
 * requests count as one request (the limit is per HTTP request, not per tier).
 * Both knobs are optional env overrides.
 */
export function resolveRateLimitConfig(
  env: Record<string, string | undefined> = process.env
): RateLimitConfig {
  return {
    limit: parsePositiveInt(
      env.STOREFRONT_PRICE_RATE_LIMIT_MAX,
      DEFAULT_RATE_LIMIT_MAX
    ),
    windowMs: parsePositiveInt(
      env.STOREFRONT_PRICE_RATE_LIMIT_WINDOW_MS,
      DEFAULT_RATE_LIMIT_WINDOW_MS
    ),
  };
}

function isValidClientIp(candidate: string | undefined): candidate is string {
  return (
    !!candidate &&
    candidate.length <= MAX_CLIENT_KEY_LENGTH &&
    (IPV4_PATTERN.test(candidate) || IPV6_PATTERN.test(candidate))
  );
}

/**
 * The client address for rate-limiting purposes. On Vercel the
 * platform-controlled `x-vercel-forwarded-for` header is preferred: its last
 * entry is the hop appended by the closest trusted proxy. `x-real-ip` is used
 * next (a single platform-set value on nginx-style proxies), then the last
 * entry of `x-forwarded-for`. The client-supplied first entry of
 * `x-forwarded-for` is never trusted, and only real IPv4/IPv6 addresses are
 * accepted, so a hostile header cannot rotate fresh keys or create unbounded
 * keys — malformed or oversized values fall through to a shared `unknown`
 * bucket.
 */
export function extractClientIp(headers: Headers): string {
  const lastValidHop = (name: string): string | undefined => {
    const hops = (headers.get(name) ?? "")
      .split(",")
      .map((hop) => hop.trim())
      .filter(Boolean);
    const lastHop = hops[hops.length - 1];
    return isValidClientIp(lastHop) ? lastHop : undefined;
  };

  const realIp = headers.get("x-real-ip")?.trim();

  return (
    lastValidHop("x-vercel-forwarded-for") ??
    (isValidClientIp(realIp) ? realIp : undefined) ??
    lastValidHop("x-forwarded-for") ??
    UNKNOWN_CLIENT_IP
  );
}

export function createRateLimiter(
  options: Partial<RateLimitConfig> & { maxKeys?: number } = {}
) {
  const limit = options.limit ?? DEFAULT_RATE_LIMIT_MAX;
  const windowMs = options.windowMs ?? DEFAULT_RATE_LIMIT_WINDOW_MS;
  const maxKeys = Math.max(1, options.maxKeys ?? DEFAULT_RATE_LIMIT_MAX_KEYS);
  const windows = new Map<string, WindowEntry>();

  function pruneExpired(now: number): void {
    for (const [key, entry] of windows) {
      if (entry.windowStart + windowMs <= now) {
        windows.delete(key);
      }
    }
  }

  function evictOldest(): void {
    while (windows.size > maxKeys) {
      const oldest = windows.keys().next().value;
      if (oldest === undefined) return;
      windows.delete(oldest);
    }
  }

  return {
    /**
     * Count one request for `clientKey` at `now` and report whether it is
     * allowed. A rejected request does not extend or reset the window, so the
     * `Retry-After` value stays stable while the caller is throttled.
     */
    check(clientKey: string, now: number = Date.now()): RateLimitResult {
      let entry = windows.get(clientKey);
      if (!entry || entry.windowStart + windowMs <= now) {
        entry = { windowStart: now, count: 0 };
        windows.delete(clientKey);
        windows.set(clientKey, entry);
      } else {
        // Refresh recency so the cap evicts the least-recently-seen clients.
        windows.delete(clientKey);
        windows.set(clientKey, entry);
      }

      const allowed = entry.count < limit;
      if (allowed) {
        entry.count += 1;
      }

      if (windows.size > maxKeys) {
        pruneExpired(now);
        evictOldest();
      }

      const resetAt = entry.windowStart + windowMs;
      const retryAfterSeconds = Math.max(1, Math.ceil((resetAt - now) / 1000));
      return {
        allowed,
        limit,
        remaining: Math.max(0, limit - entry.count),
        retryAfterSeconds: allowed ? 0 : retryAfterSeconds,
        resetAt,
      };
    },
    /** Drop all tracked windows (used by tests). */
    reset(): void {
      windows.clear();
    },
    /** Number of tracked clients (used by tests to assert the bound). */
    size(): number {
      return windows.size;
    },
  };
}

export type RateLimiter = ReturnType<typeof createRateLimiter>;
