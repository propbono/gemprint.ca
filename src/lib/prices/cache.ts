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

import { AsyncLocalStorage } from "node:async_hooks";
import type { StoredPriceRow } from "./storefront-prices";

/** Cache TTL for one product's price map. */
export const PRICE_CACHE_TTL_SECONDS = 3600;

/** Total time budget for optional Upstash work within one operation scope. */
export const PRICE_CACHE_TIMEOUT_MS = 1500;

type CacheBudget = { remainingMs: number };

const cacheBudgetStore = new AsyncLocalStorage<CacheBudget>();

/** Run optional cache work under one shared time budget. */
export function withPriceCacheTimeout<T>(
  operation: () => Promise<T>,
  timeoutMs: number = PRICE_CACHE_TIMEOUT_MS
): Promise<T> {
  if (cacheBudgetStore.getStore() != null) return operation();
  return cacheBudgetStore.run({ remainingMs: timeoutMs }, operation);
}

function currentBudget(): CacheBudget {
  return cacheBudgetStore.getStore() ?? { remainingMs: PRICE_CACHE_TIMEOUT_MS };
}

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
  command: unknown[],
  budget: CacheBudget
): Promise<UpstashResult> {
  const timeoutMs = budget.remainingMs;
  if (timeoutMs <= 0) return { ok: false };
  const startedAt = Date.now();
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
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
    budget.remainingMs = timedOut
      ? 0
      : Math.max(0, timeoutMs - (Date.now() - startedAt));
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
    const budget = currentBudget();
    try {
      const versionResult = await upstashCommand(
        config,
        ["GET", priceRowsVersionKey(productId)],
        budget
      );
      // A failed version read must not assume version "0" (which could still
      // hold an older map): report the cache disabled for this call instead.
      if (!versionResult.ok) return { hit: false, version: null };
      const version =
        versionResult.value == null ? "0" : String(versionResult.value);
      const mapResult = await upstashCommand(
        config,
        ["GET", priceRowsCacheKey(productId, version)],
        budget
      );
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
    const budget = currentBudget();
    try {
      await upstashCommand(
        config,
        [
          "SET",
          priceRowsCacheKey(productId, version),
          JSON.stringify(rows),
          "EX",
          PRICE_CACHE_TTL_SECONDS,
        ],
        budget
      );
    } catch {
      // Cache writes are best-effort; the DB remains the source of truth.
    }
  },

  async bump(productId: number): Promise<void> {
    const config = upstashConfig();
    if (!config) return;
    const budget = currentBudget();
    try {
      await upstashCommand(
        config,
        ["INCR", priceRowsVersionKey(productId)],
        budget
      );
    } catch {
      // Invalidation is best-effort; the TTL bounds any stale read.
    }
  },
};

/** Invalidate a product's shared price map by bumping its version. */
export async function bumpPriceRowsVersion(productId: number): Promise<void> {
  await sharedPriceRowsCache.bump(productId);
}
