/**
 * Server-side SinaLite pricing client + short-TTL price cache.
 *
 * The storefront never prices from the stale `GET /variants` matrix — it calls
 * SinaLite's `POST /price/{id}/{storeCode}` engine at request time. This module
 * is server-only by convention: it talks to an external host and is only
 * imported from route handlers and server components.
 */

export const SINALITE_API_BASE = "https://liveapi.sinalite.com";
export const SINALITE_STORE_CODE = 6;

const DEFAULT_TIMEOUT_MS = 8000;
const DEFAULT_CACHE_TTL_MS = 10 * 60 * 1000;

/**
 * POST /price/{id}/{storeCode} for one option combination. Returns the numeric
 * price, or `null` when the combination is not orderable or SinaLite is
 * unreachable — callers show "Price on request" in that case instead of
 * fabricating a number.
 */
export async function fetchSinaLitePrice(
  variantId: string,
  optionIds: number[],
  fetchFn: typeof fetch = fetch,
  timeoutMs: number = DEFAULT_TIMEOUT_MS
): Promise<number | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchFn(
      `${SINALITE_API_BASE}/price/${variantId}/${SINALITE_STORE_CODE}`,
      {
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
          "user-agent": "gemprint-storefront/1.0",
        },
        body: JSON.stringify({ productOptions: optionIds }),
        signal: controller.signal,
      }
    );
    if (!response.ok) return null;
    const payload: unknown = await response.json().catch(() => null);
    const raw = (payload as { price?: unknown } | null)?.price;
    const price = Number(raw);
    if (raw == null || !Number.isFinite(price)) return null;
    return price;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

type CacheEntry = {
  price: number | null;
  expiresAt: number;
};

/**
 * A tiny in-memory cache with a TTL. Kept per-instance on purpose — the goal is
 * only to stop the configurator hammering SinaLite on every click, not to be a
 * shared cache across serverless instances.
 */
export function createPriceCache(ttlMs: number = DEFAULT_CACHE_TTL_MS) {
  const store = new Map<string, CacheEntry>();
  return {
    get(key: string, now: number = Date.now()): number | null | undefined {
      const entry = store.get(key);
      if (!entry) return undefined;
      if (entry.expiresAt <= now) {
        store.delete(key);
        return undefined;
      }
      return entry.price;
    },
    set(key: string, price: number | null, now: number = Date.now()): void {
      store.set(key, { price, expiresAt: now + ttlMs });
    },
  };
}

/** A deterministic cache key for one variant + option combination. */
export function priceCacheKey(variantId: string, optionIds: number[]): string {
  return `${variantId}:${[...optionIds].sort((a, b) => a - b).join(",")}`;
}
