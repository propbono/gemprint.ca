/**
 * Nightly SinaLite price matrix refresh (server-only).
 *
 * Pulls the full SinaLite price matrix (`GET /variants/{id}/{offset}` — 1000
 * rows per call) for every active product and upserts it into the
 * `product-prices` collection keyed by `(product, key)`. `basePrice`,
 * `optionIds` and `fetchedAt` are written; `priceOverride` / `manuallyEdited`
 * are never touched, so an operator's manual price override survives every
 * refresh. Rows that disappear from the matrix are intentionally left alone
 * (see README "Price catalogue").
 *
 * Cadence: the `pricing` global's `priceRefreshDays` (1 / 3 / 7) plus
 * `lastPriceRefreshAt` gate the run. `?force` is not exposed on the cron route;
 * only an in-process caller (tests / a guarded admin action) can force a run.
 *
 * Batching: a run stops starting new products once the ~40s time budget is
 * used and persists `priceRefreshCursor` (the last completed product id) so the
 * next run continues where this one stopped. When every product is processed
 * the cursor resets and `lastPriceRefreshAt` + `lastPriceRefreshSummary` are
 * written.
 *
 * Everything external is injectable (`fetchFn`, `now`, `payload`, `logger`,
 * `timeBudgetMs`) so the service is unit-testable without network or DB.
 */

import { type Payload, type Where, getPayload } from "payload";
import config from "../../../payload.config";
import { SINALITE_API_BASE, fetchSinaLitePrice } from "../sinalite";

/** Rows per `GET /variants/{id}/{offset}` page. */
export const SINALITE_VARIANTS_PAGE_SIZE = 1000;

/** Per-request timeout for the variants matrix call. */
export const SINALITE_VARIANTS_TIMEOUT_MS = 15_000;

/** Default wall-clock budget for one refresh run (~40s, below function limits). */
export const DEFAULT_REFRESH_BUDGET_MS = 40_000;

/** How many rows per product are re-priced through POST /price as a spot-check. */
export const SPOT_CHECK_SAMPLE_SIZE = 3;

/** Allowed difference between the matrix price and the live engine price. */
export const SPOT_CHECK_TOLERANCE = 0.01;

const USER_AGENT = "gemprint-price-refresh/1.0";

export type PriceRefreshDays = 1 | 3 | 7;

export const PRICE_REFRESH_DAYS: readonly PriceRefreshDays[] = [1, 3, 7];
export const DEFAULT_PRICE_REFRESH_DAYS: PriceRefreshDays = 1;

/** The subset of the `pricing` global the refresh reads/writes. */
export type PricingRefreshSettings = {
  priceRefreshDays?: string | number | null;
  lastPriceRefreshAt?: string | Date | null;
  lastPriceRefreshSummary?: string | null;
  priceRefreshCursor?: string | null;
};

export type SinaLiteVariantRow = {
  key: string;
  price: number;
};

export type SinaLiteVariantsErrorKind =
  | "http"
  | "invalid_json"
  | "invalid_shape"
  | "timeout"
  | "network";

/**
 * Typed error for the SinaLite variants matrix call so callers never see a raw
 * fetch/JSON exception.
 */
export class SinaLiteVariantsError extends Error {
  readonly kind: SinaLiteVariantsErrorKind;
  readonly status?: number;

  constructor(
    kind: SinaLiteVariantsErrorKind,
    message: string,
    status?: number
  ) {
    super(message);
    this.name = "SinaLiteVariantsError";
    this.kind = kind;
    this.status = status;
  }
}

export function roundPrice(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Normalise a stored/global value into one of the supported cadences. */
export function resolvePriceRefreshDays(value: unknown): PriceRefreshDays {
  const parsed = typeof value === "string" ? Number(value) : value;
  if (parsed === 3 || parsed === 7) return parsed;
  return DEFAULT_PRICE_REFRESH_DAYS;
}

/** Split a SinaLite option key (e.g. "4-5-30-79-93-540") into option ids. */
export function parseOptionIds(key: string): number[] {
  return key
    .split("-")
    .map((part) => Number(part))
    .filter((value) => Number.isFinite(value));
}

export type RefreshCadenceResult = {
  due: boolean;
  reason: string;
  nextDueAt: Date | null;
};

function toValidDate(value: string | Date | null | undefined): Date | null {
  if (value == null) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Grace window so a fixed daily cron (e.g. `0 7 * * *`) is due even when the
 * previous run recorded `lastPriceRefreshAt` a few milliseconds after the
 * cron second (e.g. 07:00:00.250 vs the next day's 07:00:00.000).
 */
export const CADENCE_GRACE_MS = 5 * 60 * 1000;

/**
 * Cadence check: due when there is no valid `lastPriceRefreshAt`, otherwise
 * when at least `priceRefreshDays × 24h` has elapsed (within a small grace).
 */
export function evaluateRefreshCadence({
  now,
  lastRefreshAt,
  refreshDays,
}: {
  now: Date;
  lastRefreshAt: string | Date | null | undefined;
  refreshDays: unknown;
}): RefreshCadenceResult {
  const days = resolvePriceRefreshDays(refreshDays);
  const last = toValidDate(lastRefreshAt);
  if (!last) {
    return {
      due: true,
      reason: "no previous price refresh recorded",
      nextDueAt: null,
    };
  }
  const nextDueAt = new Date(last.getTime() + days * DAY_MS);
  if (now.getTime() < nextDueAt.getTime() - CADENCE_GRACE_MS) {
    return {
      due: false,
      reason: `not due until ${nextDueAt.toISOString()} (cadence ${days} day(s))`,
      nextDueAt,
    };
  }
  return {
    due: true,
    reason: `last refresh ${last.toISOString()} is older than ${days} day(s)`,
    nextDueAt,
  };
}

function validateVariantRow(row: unknown, index: number): SinaLiteVariantRow {
  if (typeof row !== "object" || row === null) {
    throw new SinaLiteVariantsError(
      "invalid_shape",
      `variants row ${index} is not an object`
    );
  }
  const record = row as { key?: unknown; price?: unknown };
  const key = record.key;
  const price = Number(record.price);
  if (typeof key !== "string" || key.trim() === "") {
    throw new SinaLiteVariantsError(
      "invalid_shape",
      `variants row ${index} has no key`
    );
  }
  if (record.price == null || !Number.isFinite(price)) {
    throw new SinaLiteVariantsError(
      "invalid_shape",
      `variants row ${index} (${key}) has no numeric price`
    );
  }
  return { key, price: roundPrice(price) };
}

function parseVariantsPayload(
  payload: unknown,
  variantId: string
): SinaLiteVariantRow[] {
  if (!Array.isArray(payload)) {
    throw new SinaLiteVariantsError(
      "invalid_shape",
      `SinaLite variants response for ${variantId} was not an array`
    );
  }
  return payload.map(validateVariantRow);
}

async function requestVariantsPage({
  variantId,
  offset,
  fetchFn,
  timeoutMs,
}: {
  variantId: string;
  offset: number;
  fetchFn: typeof fetch;
  timeoutMs: number;
}): Promise<SinaLiteVariantRow[]> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    const response = await fetchFn(
      `${SINALITE_API_BASE}/variants/${encodeURIComponent(variantId)}/${offset}`,
      {
        method: "GET",
        headers: {
          accept: "application/json",
          "user-agent": USER_AGENT,
        },
        signal: controller.signal,
      }
    );
    if (!response.ok) {
      throw new SinaLiteVariantsError(
        "http",
        `SinaLite variants request for ${variantId} returned HTTP ${response.status}`,
        response.status
      );
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new SinaLiteVariantsError(
        "invalid_json",
        `SinaLite variants response for ${variantId} was not valid JSON`
      );
    }
    return parseVariantsPayload(payload, variantId);
  } catch (error) {
    if (error instanceof SinaLiteVariantsError) throw error;
    if (timedOut || (error instanceof Error && error.name === "AbortError")) {
      throw new SinaLiteVariantsError(
        "timeout",
        `SinaLite variants request for ${variantId} timed out after ${timeoutMs}ms`
      );
    }
    throw new SinaLiteVariantsError(
      "network",
      `SinaLite variants request for ${variantId} failed: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetch the full SinaLite price matrix for one product variant.
 *
 * Pages `GET /variants/{variantId}/{offset}` (1000 rows per call) until a page
 * comes back short/empty. The API rejects requests without a `user-agent`
 * header, so every call sends one. Non-2xx, invalid JSON, a bad payload shape
 * or a timeout all surface as `SinaLiteVariantsError`.
 *
 * The live endpoint has been observed to ignore the offset and repeat page 0;
 * pagination therefore also stops when a page contributes no new keys, which
 * keeps a run finite instead of looping forever. When a full page repeats with
 * no new keys the matrix is silently truncated, so `onTruncated` is invoked to
 * let callers surface that instead of dropping rows without a signal.
 */
export async function fetchSinaLiteVariants(
  variantId: string,
  fetchFn: typeof fetch = fetch,
  options: {
    timeoutMs?: number;
    pageSize?: number;
    onTruncated?: (info: { variantId: string; offset: number }) => void;
  } = {}
): Promise<SinaLiteVariantRow[]> {
  const timeoutMs = options.timeoutMs ?? SINALITE_VARIANTS_TIMEOUT_MS;
  const pageSize = options.pageSize ?? SINALITE_VARIANTS_PAGE_SIZE;

  const collected = new Map<string, SinaLiteVariantRow>();
  let offset = 0;

  for (;;) {
    const rows = await requestVariantsPage({
      variantId,
      offset,
      fetchFn,
      timeoutMs,
    });
    let newKeys = 0;
    for (const row of rows) {
      if (!collected.has(row.key)) newKeys += 1;
      collected.set(row.key, row);
    }
    if (rows.length < pageSize) break;
    if (newKeys === 0) {
      options.onTruncated?.({ variantId, offset });
      break;
    }
    offset += rows.length;
  }

  return [...collected.values()];
}

/**
 * Deterministically pick up to `max` rows evenly spread across the matrix for
 * the POST /price spot-check.
 */
export function selectSpotCheckRows(
  rows: SinaLiteVariantRow[],
  max: number = SPOT_CHECK_SAMPLE_SIZE
): SinaLiteVariantRow[] {
  if (rows.length === 0 || max <= 0) return [];
  if (rows.length <= max) return rows.slice();
  const picked = new Set<number>();
  for (let i = 0; i < max; i += 1) {
    const index = Math.round((i * (rows.length - 1)) / (max - 1));
    picked.add(index);
  }
  return [...picked].sort((a, b) => a - b).map((index) => rows[index]);
}

export type RefreshProductPricesOptions = {
  force?: boolean;
  now?: Date;
  fetchFn?: typeof fetch;
  payload?: Payload;
  logger?: (message: string) => void;
  timeBudgetMs?: number;
  spotCheckSampleSize?: number;
};

export type RefreshProductPricesResult =
  | { skipped: true; reason: string }
  | {
      skipped: false;
      completed: boolean;
      productsProcessed: number;
      rowsUpserted: number;
      rowsCreated: number;
      rowsUpdated: number;
      mismatches: number;
      errors: number;
      truncatedMatrices: number;
      cursor: string | null;
      summary: string;
      lastPriceRefreshAt: string | null;
    };

type ProductForRefresh = {
  id: number;
  sinaLiteProductId?: string | null;
};

type ExistingPriceRow = {
  id: number;
  key: string;
};

function defaultLogger(message: string): void {
  process.stderr.write(`${message}\n`);
}

function formatSummary(counts: {
  productsProcessed: number;
  rowsUpserted: number;
  mismatches: number;
  errors: number;
  truncatedMatrices: number;
}): string {
  let summary = `${counts.productsProcessed} product(s) processed, ${counts.rowsUpserted} row(s) upserted, ${counts.mismatches} spot-check mismatch(es)`;
  if (counts.truncatedMatrices > 0) {
    summary += `, ${counts.truncatedMatrices} truncated matrix(es)`;
  }
  if (counts.errors > 0) {
    summary += `, ${counts.errors} product error(s)`;
  }
  return summary;
}

function parseCursorId(cursor: string | null | undefined): number | null {
  if (!cursor) return null;
  const parsed = Number(cursor);
  return Number.isFinite(parsed) ? parsed : null;
}

async function loadProductsForRefresh(
  db: Payload,
  cursorId: number | null
): Promise<ProductForRefresh[]> {
  const where: Where[] = [
    { active: { equals: true } },
    { sinaLiteProductId: { exists: true } },
  ];
  if (cursorId != null) {
    where.push({ id: { greater_than: cursorId } });
  }
  const found = await db.find({
    collection: "products",
    where: { and: where },
    sort: "id",
    depth: 0,
    pagination: false,
    overrideAccess: true,
  });
  return (found.docs as ProductForRefresh[]).filter(
    (product) =>
      typeof product.sinaLiteProductId === "string" &&
      product.sinaLiteProductId.trim() !== ""
  );
}

async function upsertProductRows(
  db: Payload,
  productId: number,
  rows: SinaLiteVariantRow[],
  fetchedAt: string
): Promise<{ created: number; updated: number }> {
  const existing = await db.find({
    collection: "product-prices",
    where: { product: { equals: productId } },
    depth: 0,
    pagination: false,
    overrideAccess: true,
  });
  const existingByKey = new Map<string, number>();
  for (const doc of existing.docs as ExistingPriceRow[]) {
    existingByKey.set(doc.key, doc.id);
  }

  let created = 0;
  let updated = 0;
  for (const row of rows) {
    const optionIds = parseOptionIds(row.key);
    const basePrice = roundPrice(row.price);
    const existingId = existingByKey.get(row.key);
    if (existingId != null) {
      // Only the SinaLite-owned fields are written — priceOverride and
      // manuallyEdited are never part of this update.
      await db.update({
        collection: "product-prices",
        id: existingId,
        data: { basePrice, optionIds, fetchedAt },
        depth: 0,
        overrideAccess: true,
      });
      updated += 1;
    } else {
      await db.create({
        collection: "product-prices",
        data: {
          product: productId,
          key: row.key,
          optionIds,
          basePrice,
          fetchedAt,
        },
        depth: 0,
        overrideAccess: true,
      });
      created += 1;
    }
  }
  return { created, updated };
}

/**
 * Spot-check a small sample through the live POST /price engine. A mismatch is
 * logged and counted, never fatal.
 */
async function spotCheckProduct({
  productId,
  variantId,
  rows,
  sampleSize,
  fetchFn,
  logger,
}: {
  productId: number;
  variantId: string;
  rows: SinaLiteVariantRow[];
  sampleSize: number;
  fetchFn: typeof fetch;
  logger: (message: string) => void;
}): Promise<number> {
  let mismatches = 0;
  for (const row of selectSpotCheckRows(rows, sampleSize)) {
    const spotPrice = await fetchSinaLitePrice(
      variantId,
      parseOptionIds(row.key),
      fetchFn
    );
    if (spotPrice == null) continue;
    if (Math.abs(spotPrice - row.price) > SPOT_CHECK_TOLERANCE) {
      mismatches += 1;
      logger(
        `price refresh spot-check mismatch: product ${productId} key ${row.key} matrix ${row.price} vs engine ${spotPrice}`
      );
    }
  }
  return mismatches;
}

type ProductRefreshOutcome =
  | {
      ok: true;
      created: number;
      updated: number;
      mismatches: number;
      truncated: boolean;
    }
  | { ok: false; error: string };

async function refreshOneProduct({
  db,
  product,
  fetchFn,
  fetchedAt,
  spotCheckSize,
  logger,
}: {
  db: Payload;
  product: ProductForRefresh;
  fetchFn: typeof fetch;
  fetchedAt: string;
  spotCheckSize: number;
  logger: (message: string) => void;
}): Promise<ProductRefreshOutcome> {
  const variantId = product.sinaLiteProductId as string;
  try {
    let truncated = false;
    const rows = await fetchSinaLiteVariants(variantId, fetchFn, {
      onTruncated: ({ offset }) => {
        truncated = true;
        logger(
          `price refresh truncated matrix for product ${product.id} (${variantId}) at offset ${offset}: full page repeated with no new keys`
        );
      },
    });
    const { created, updated } = await upsertProductRows(
      db,
      product.id,
      rows,
      fetchedAt
    );
    const mismatches = await spotCheckProduct({
      productId: product.id,
      variantId,
      rows,
      sampleSize: spotCheckSize,
      fetchFn,
      logger,
    });
    return { ok: true, created, updated, mismatches, truncated };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

async function saveRefreshCursor(
  db: Payload,
  cursor: string | null
): Promise<void> {
  await db.updateGlobal({
    slug: "pricing",
    data: { priceRefreshCursor: cursor },
    overrideAccess: true,
  });
}

type RefreshTally = {
  productsProcessed: number;
  rowsCreated: number;
  rowsUpdated: number;
  mismatches: number;
  errors: number;
  truncatedMatrices: number;
  completed: boolean;
  lastProcessedId: string | null;
};

async function processRefreshBatch({
  db,
  products,
  cursorId,
  fetchFn,
  fetchedAt,
  timeBudgetMs,
  spotCheckSize,
  logger,
}: {
  db: Payload;
  products: ProductForRefresh[];
  cursorId: number | null;
  fetchFn: typeof fetch;
  fetchedAt: string;
  timeBudgetMs: number;
  spotCheckSize: number;
  logger: (message: string) => void;
}): Promise<RefreshTally> {
  const startedAt = Date.now();
  const tally: RefreshTally = {
    productsProcessed: 0,
    rowsCreated: 0,
    rowsUpdated: 0,
    mismatches: 0,
    errors: 0,
    truncatedMatrices: 0,
    completed: true,
    lastProcessedId: cursorId != null ? String(cursorId) : null,
  };

  for (const product of products) {
    if (tally.productsProcessed > 0 && Date.now() - startedAt >= timeBudgetMs) {
      tally.completed = false;
      break;
    }

    const outcome = await refreshOneProduct({
      db,
      product,
      fetchFn,
      fetchedAt,
      spotCheckSize,
      logger,
    });
    if (outcome.ok) {
      tally.rowsCreated += outcome.created;
      tally.rowsUpdated += outcome.updated;
      tally.mismatches += outcome.mismatches;
      if (outcome.truncated) tally.truncatedMatrices += 1;
    } else {
      tally.errors += 1;
      logger(
        `price refresh failed for product ${product.id}: ${outcome.error}`
      );
    }
    tally.productsProcessed += 1;
    tally.lastProcessedId = String(product.id);
    await saveRefreshCursor(db, tally.lastProcessedId);
  }

  return tally;
}

/**
 * Refresh the SinaLite price matrix into `product-prices`.
 *
 * See the module docblock for cadence, batching and override invariants.
 */
export async function refreshProductPrices(
  options: RefreshProductPricesOptions = {}
): Promise<RefreshProductPricesResult> {
  const now = options.now ?? new Date();
  const fetchFn = options.fetchFn ?? fetch;
  const logger = options.logger ?? defaultLogger;
  const timeBudgetMs = options.timeBudgetMs ?? DEFAULT_REFRESH_BUDGET_MS;
  const spotCheckSize = options.spotCheckSampleSize ?? SPOT_CHECK_SAMPLE_SIZE;

  const db = options.payload ?? (await getPayload({ config }));

  const settings = (await db.findGlobal({
    slug: "pricing",
    depth: 0,
    overrideAccess: true,
  })) as PricingRefreshSettings;

  if (!options.force) {
    const cadence = evaluateRefreshCadence({
      now,
      lastRefreshAt: settings.lastPriceRefreshAt,
      refreshDays: settings.priceRefreshDays,
    });
    if (!cadence.due) {
      return { skipped: true, reason: cadence.reason };
    }
  }

  const cursorId = parseCursorId(settings.priceRefreshCursor);
  const products = await loadProductsForRefresh(db, cursorId);
  const fetchedAt = now.toISOString();

  const tally = await processRefreshBatch({
    db,
    products,
    cursorId,
    fetchFn,
    fetchedAt,
    timeBudgetMs,
    spotCheckSize,
    logger,
  });

  const rowsUpserted = tally.rowsCreated + tally.rowsUpdated;
  const summary = formatSummary({
    productsProcessed: tally.productsProcessed,
    rowsUpserted,
    mismatches: tally.mismatches,
    errors: tally.errors,
    truncatedMatrices: tally.truncatedMatrices,
  });

  const baseResult = {
    skipped: false as const,
    completed: tally.completed,
    productsProcessed: tally.productsProcessed,
    rowsUpserted,
    rowsCreated: tally.rowsCreated,
    rowsUpdated: tally.rowsUpdated,
    mismatches: tally.mismatches,
    errors: tally.errors,
    truncatedMatrices: tally.truncatedMatrices,
    cursor: tally.lastProcessedId,
    summary,
  };

  if (!tally.completed) {
    return { ...baseResult, lastPriceRefreshAt: null };
  }

  await db.updateGlobal({
    slug: "pricing",
    data: {
      priceRefreshCursor: null,
      lastPriceRefreshAt: fetchedAt,
      lastPriceRefreshSummary: summary,
    },
    overrideAccess: true,
  });

  return {
    ...baseResult,
    cursor: null,
    lastPriceRefreshAt: fetchedAt,
  };
}
