/**
 * Server-side SinaLite pricing client + short-TTL price cache.
 *
 * The storefront prices through the shared write-through quote service
 * (`src/lib/prices/quote.ts`) over Payload's sparse `product-prices` cache;
 * this module's `POST /price/{id}/{storeCode}` engine quotes a combination once
 * on a cache miss (the row is then stored). Server-only by convention: it
 * talks to an external host and is only imported from route handlers and
 * server components.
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

/** Cap on cached combinations; oldest-seen entries are evicted first (LRU). */
export const DEFAULT_PRICE_CACHE_MAX_ENTRIES = 500;

/**
 * A tiny in-memory cache with a TTL, a size cap and single-flight loading.
 *
 * Kept per-instance on purpose: the goal is to stop the configurator hammering
 * SinaLite on every click, not to be a shared cache across serverless
 * instances. No shared store (Upstash/Redis or similar) is provisioned, so on
 * Vercel every warm instance misses on its own and populates its own copy.
 *
 * The cache is bounded (`maxEntries`, least-recently-used eviction) because the
 * public price endpoint lets a caller choose option combinations, so without a
 * cap a hostile caller could grow this map without bound.
 */
export function createPriceCache(
  ttlMs: number = DEFAULT_CACHE_TTL_MS,
  maxEntries: number = DEFAULT_PRICE_CACHE_MAX_ENTRIES
) {
  const cap = Math.max(1, maxEntries);
  const store = new Map<string, CacheEntry>();
  const inFlight = new Map<string, Promise<number | null>>();

  function evictIfNeeded(): void {
    while (store.size > cap) {
      const oldest = store.keys().next().value;
      if (oldest === undefined) return;
      store.delete(oldest);
    }
  }

  function get(
    key: string,
    now: number = Date.now()
  ): number | null | undefined {
    const entry = store.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= now) {
      store.delete(key);
      return undefined;
    }
    // Refresh recency so the LRU cap evicts least-recently-used entries first.
    store.delete(key);
    store.set(key, entry);
    return entry.price;
  }

  function set(
    key: string,
    price: number | null,
    now: number = Date.now()
  ): void {
    store.delete(key);
    store.set(key, { price, expiresAt: now + ttlMs });
    evictIfNeeded();
  }

  return {
    get,
    set,
    /**
     * Return the cached value, or run `load` once for this key even when
     * several identical requests are in flight at the same time (single-flight),
     * so a burst costs SinaLite a single call instead of one per request.
     */
    async getOrFetch(
      key: string,
      load: () => Promise<number | null>,
      now: number = Date.now()
    ): Promise<number | null> {
      const cached = get(key, now);
      if (cached !== undefined) return cached;
      const existing = inFlight.get(key);
      if (existing) return existing;
      const pending = (async () => {
        try {
          const value = await load();
          set(key, value, now);
          return value;
        } finally {
          inFlight.delete(key);
        }
      })();
      inFlight.set(key, pending);
      return pending;
    },
    /** Cached entry count (used by tests to assert the bound). */
    size(): number {
      return store.size;
    },
    /** In-flight load count (used by tests to assert dedupe cleanup). */
    inFlightSize(): number {
      return inFlight.size;
    },
  };
}

/** A deterministic cache key for one variant + option combination. */
export function priceCacheKey(variantId: string, optionIds: number[]): string {
  return `${variantId}:${[...optionIds].sort((a, b) => a - b).join(",")}`;
}
