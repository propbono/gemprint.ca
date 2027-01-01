/**
 * Shared Upstash read-through cache for the sparse `product-prices` map
 * (server-only).
 *
 * The database (`product-prices` in Postgres) stays authoritative — checkout
 * and admin authority reads always read Payload directly (`quote.ts` skips
 * this cache when `useSharedCache: false` or an explicit Payload client is
 * supplied). This cache only accelerates the public read path so a warm
 * product's rows are served across every serverless instance without a
 * Payload query.
 *
 * Shape: one JSON blob per product, versioned by a separate version key.
 *   - `prices:version:{productId}` — integer bumped (INCR) after the
 *     `ProductPrices` write transaction commits (see `post-commit.ts`).
 *   - `prices:{productId}:v{version}` — JSON array of stored price rows,
 *     TTL 1 hour.
 *
 * Writing the map under the version observed *before* the DB read means a
 * concurrent bump can only leave an unreachable old-version key behind; the
 * next lookup reads the new version, misses, and repopulates from the DB.
 *
 * Uses the Upstash REST API directly (no client dependency). Configured via
 * `KV_REST_API_URL` / `KV_REST_API_TOKEN`; when either is unset every
 * operation is a silent no-op so local dev/tests work without Upstash. Any
 * network/HTTP/parse failure degrades to a cache miss and never throws.
 */

import type { StoredPriceRow } from "./storefront-prices";

/** Cache TTL for one product's price map. */
export const PRICE_CACHE_TTL_SECONDS = 3600;

/** Upper bound on one Upstash REST call so a slow cache never stalls a quote. */
export const PRICE_CACHE_TIMEOUT_MS = 1500;

export type PriceRowsCacheLookup =
  | { hit: true; rows: StoredPriceRow[] }
  | { hit: false; version: string | null };

export type PriceRowsCache = {
  lookup(productId: number): Promise<PriceRowsCacheLookup>;
  store(
    productId: number,
    version: string,
    rows: StoredPriceRow[]
  ): Promise<void>;
  bump(productId: number): Promise<void>;
};

export function priceRowsVersionKey(productId: number): string {
  return `prices:version:${productId}`;
}

export function priceRowsCacheKey(productId: number, version: string): string {
  return `prices:${productId}:v${version}`;
}

type UpstashConfig = { url: string; token: string };

function upstashConfig(): UpstashConfig | null {
  const url = (process.env.KV_REST_API_URL ?? "").trim();
  const token = (process.env.KV_REST_API_TOKEN ?? "").trim();
  if (url.length === 0 || token.length === 0) return null;
  return { url, token };
}

type UpstashResult = { ok: true; value: unknown } | { ok: false };

async function upstashCommand(
  config: UpstashConfig,
  command: unknown[]
): Promise<UpstashResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PRICE_CACHE_TIMEOUT_MS);
  try {
    const response = await fetch(config.url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${config.token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(command),
      signal: controller.signal,
    });
    if (!response.ok) return { ok: false };
    const payload = (await response.json().catch(() => null)) as {
      result?: unknown;
      error?: unknown;
    } | null;
    if (!payload || payload.error != null) return { ok: false };
    return { ok: true, value: payload.result ?? null };
  } catch {
    return { ok: false };
  } finally {
    clearTimeout(timer);
  }
}

function parseRows(raw: unknown): StoredPriceRow[] | null {
  if (typeof raw !== "string" || raw.trim() === "") return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    return parsed as StoredPriceRow[];
  } catch {
    return null;
  }
}

export const sharedPriceRowsCache: PriceRowsCache = {
  async lookup(productId: number): Promise<PriceRowsCacheLookup> {
    const config = upstashConfig();
    if (!config) return { hit: false, version: null };
    try {
      const versionResult = await upstashCommand(config, [
        "GET",
        priceRowsVersionKey(productId),
      ]);
      // A failed version read must not assume version "0" (which could still
      // hold an older map): report the cache disabled for this call instead.
      if (!versionResult.ok) return { hit: false, version: null };
      const version =
        versionResult.value == null ? "0" : String(versionResult.value);
      const mapResult = await upstashCommand(config, [
        "GET",
        priceRowsCacheKey(productId, version),
      ]);
      if (!mapResult.ok) return { hit: false, version };
      const rows = parseRows(mapResult.value);
      if (rows) return { hit: true, rows };
      return { hit: false, version };
    } catch {
      return { hit: false, version: null };
    }
  },

  async store(
    productId: number,
    version: string,
    rows: StoredPriceRow[]
  ): Promise<void> {
    const config = upstashConfig();
    if (!config) return;
    try {
      await upstashCommand(config, [
        "SET",
        priceRowsCacheKey(productId, version),
        JSON.stringify(rows),
        "EX",
        PRICE_CACHE_TTL_SECONDS,
      ]);
    } catch {
      // Cache writes are best-effort; the DB remains the source of truth.
    }
  },

  async bump(productId: number): Promise<void> {
    const config = upstashConfig();
    if (!config) return;
    try {
      await upstashCommand(config, ["INCR", priceRowsVersionKey(productId)]);
    } catch {
      // Invalidation is best-effort; the TTL bounds any stale read.
    }
  },
};

/** Invalidate a product's shared price map by bumping its version. */
export async function bumpPriceRowsVersion(productId: number): Promise<void> {
  await sharedPriceRowsCache.bump(productId);
}
