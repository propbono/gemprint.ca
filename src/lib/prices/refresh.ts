/**
 * SinaLite price refresh service (server-only; dormant without the retired
 * scheduled cron — stale rows self-heal on use through `quote.ts`, and this
 * service only runs if its CRON_SECRET-protected endpoint is invoked manually).
 *
 * The `product-prices` collection is a **sparse write-through cache**, not a
 * full mirror of the SinaLite matrix (`GET /variants/{id}/{offset}` can return
 * ~21,000 rows per product). This module therefore never pulls the full
 * matrix. It runs two resumable, budget-bounded phases:
 *
 *   1. **Stale stored rows** — re-prices only the `product-prices` rows whose
 *      `fetchedAt` is older than the `pricing.priceRefreshDays` cadence
 *      (1/3/7), skipping operator overrides and counting failures. Resumes via
 *      `pricing.priceRefreshCursor` (last processed row id).
 *   2. **From-price min scan** — pages the SinaLite variants matrix per active
 *      product and writes only the cheapest wholesale `price` back to the
 *      product's `basePrice` (2dp). Resumes via `pricing.priceFromCursor`
 *      (`productId:offset:minPrice`, carrying the running minimum so a resumed
 *      product never loses the cheapest price from already-scanned pages).
 *
 * Each phase gets an independent share of the wall-clock budget
 * (`DEFAULT_REFRESH_BUDGET_MS`, well below the Vercel `maxDuration = 60`) so a
 * large phase-1 backlog cannot starve the from-price scan. Cursors are
 * persisted after each phase so a later manual invocation continues; when both
 * phases finish, `lastPriceRefreshAt` + `lastPriceRefreshSummary` are written
 * and the cursors reset. Operator `priceOverride` / `manuallyEdited` are never
 * written.
 *
 * Everything external is injectable (`fetchFn`, `now`, `payload`, `logger`,
 * `timeBudgetMs`) so the service is unit-testable without network or DB.
 */

import { type Payload, type Where, getPayload } from "payload";
import config from "../../../payload.config";
import { SINALITE_API_BASE, fetchSinaLitePrice } from "../sinalite";
import { rowOptionIds } from "./storefront-prices";

/** Rows per `GET /variants/{id}/{offset}` page. */
export const SINALITE_VARIANTS_PAGE_SIZE = 1000;

/** Per-request timeout for the variants matrix call. */
export const SINALITE_VARIANTS_TIMEOUT_MS = 15_000;

/**
 * Default wall-clock budget for one refresh run. Kept well below the route's
 * `maxDuration = 60` (Vercel Hobby max) so a large phase can never overrun the
 * function even with the remaining work of the loop checks.
 */
export const DEFAULT_REFRESH_BUDGET_MS = 30_000;

/** Rows pulled per `product-prices` page during the stale-row phase. */
const STALE_ROW_PAGE_SIZE = 100;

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
  priceFromCursor?: string | null;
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

export type RefreshProductPricesOptions = {
  force?: boolean;
  now?: Date;
  fetchFn?: typeof fetch;
  payload?: Payload;
  logger?: (message: string) => void;
  timeBudgetMs?: number;
};

export type RefreshProductPricesResult =
  | { skipped: true; reason: string }
  | {
      skipped: false;
      completed: boolean;
      rowsRefreshed: number;
      refreshErrors: number;
      productsScanned: number;
      scanErrors: number;
      cursor: string | null;
      fromCursor: string | null;
      summary: string;
      lastPriceRefreshAt: string | null;
    };

type ProductForScan = {
  id: number;
  sinaLiteProductId?: string | null;
};

type StalePriceRow = {
  id: number;
  product:
    | number
    | { id?: number | string; sinaLiteProductId?: string | null }
    | null;
  optionIds?: unknown;
  key?: string | null;
};

function defaultLogger(message: string): void {
  process.stderr.write(`${message}\n`);
}

function formatRefreshSummary(counts: {
  rowsRefreshed: number;
  refreshErrors: number;
  productsScanned: number;
  scanErrors: number;
}): string {
  return [
    `${counts.rowsRefreshed} stored row(s) refreshed`,
    `${counts.refreshErrors} refresh error(s)`,
    `${counts.productsScanned} product(s) from-price scanned`,
    `${counts.scanErrors} scan error(s)`,
  ].join(", ");
}

function parseCursorId(cursor: string | null | undefined): number | null {
  if (!cursor) return null;
  const parsed = Number(cursor);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseFromCursor(cursor: string | null | undefined): {
  productId: number | null;
  offset: number;
  minPrice: number | null;
} {
  if (!cursor) return { productId: null, offset: 0, minPrice: null };
  const [productPart, offsetPart, minPart] = cursor.split(":");
  const productId = Number(productPart);
  const offset = Number(offsetPart);
  const minPrice =
    minPart === undefined || minPart === "" ? null : Number(minPart);
  return {
    productId: Number.isFinite(productId) ? productId : null,
    offset: Number.isFinite(offset) && offset >= 0 ? offset : 0,
    minPrice: minPrice != null && Number.isFinite(minPrice) ? minPrice : null,
  };
}

function formatFromCursor(
  productId: number,
  offset: number,
  minPrice: number | null
): string {
  return minPrice == null
    ? `${productId}:${offset}`
    : `${productId}:${offset}:${minPrice}`;
}

async function loadActiveProducts(db: Payload): Promise<ProductForScan[]> {
  const found = await db.find({
    collection: "products",
    where: { active: { equals: true }, sinaLiteProductId: { exists: true } },
    sort: "id",
    depth: 0,
    pagination: false,
    overrideAccess: true,
  });
  return (found.docs as ProductForScan[]).filter(
    (product) =>
      typeof product.sinaLiteProductId === "string" &&
      product.sinaLiteProductId.trim() !== ""
  );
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

async function saveFromCursor(
  db: Payload,
  cursor: string | null
): Promise<void> {
  await db.updateGlobal({
    slug: "pricing",
    data: { priceFromCursor: cursor },
    overrideAccess: true,
  });
}

type StaleRowPhaseResult = {
  completed: boolean;
  rowsRefreshed: number;
  errors: number;
  cursor: string | null;
};

function budgetExceeded(startedAt: number, timeBudgetMs: number): boolean {
  return Date.now() - startedAt >= timeBudgetMs;
}

/** Re-price one stale row; returns whether it refreshed or failed. */
async function refreshStaleRow({
  db,
  row,
  fetchFn,
  fetchedAt,
  logger,
}: {
  db: Payload;
  row: StalePriceRow;
  fetchFn: typeof fetch;
  fetchedAt: string;
  logger: (message: string) => void;
}): Promise<{ refreshed: boolean; failed: boolean }> {
  const product = row.product;
  const variantId =
    product && typeof product === "object"
      ? (product.sinaLiteProductId ?? null)
      : null;
  const optionIds = rowOptionIds(row);

  if (
    typeof variantId !== "string" ||
    variantId === "" ||
    optionIds.length === 0
  ) {
    logger(
      `price refresh: cannot re-price row ${row.id} (missing SinaLite id or option ids)`
    );
    return { refreshed: false, failed: true };
  }

  const price = await fetchSinaLitePrice(variantId, optionIds, fetchFn);
  if (price == null) {
    logger(`price refresh: stale row ${row.id} re-price failed`);
    return { refreshed: false, failed: true };
  }

  try {
    await db.update({
      collection: "product-prices",
      id: row.id,
      data: { basePrice: roundPrice(price), fetchedAt },
      depth: 0,
      overrideAccess: true,
    });
    return { refreshed: true, failed: false };
  } catch {
    logger(`price refresh: stale row ${row.id} update failed`);
    return { refreshed: false, failed: true };
  }
}

function buildStaleRowsWhere(
  thresholdIso: string,
  cursorId: number | null
): Where {
  return {
    and: [
      {
        or: [
          { manuallyEdited: { equals: false } },
          { manuallyEdited: { exists: false } },
        ],
      },
      { priceOverride: { exists: false } },
      { fetchedAt: { less_than: thresholdIso } },
      ...(cursorId != null ? [{ id: { greater_than: cursorId } }] : []),
    ],
  };
}

type StaleRowsState = {
  rowsRefreshed: number;
  errors: number;
  lastId: number | null;
};

/** Re-price one page of stale rows; true when the budget stopped the page. */
async function processStalePage({
  db,
  docs,
  fetchFn,
  fetchedAt,
  logger,
  startedAt,
  timeBudgetMs,
  state,
}: {
  db: Payload;
  docs: StalePriceRow[];
  fetchFn: typeof fetch;
  fetchedAt: string;
  logger: (message: string) => void;
  startedAt: number;
  timeBudgetMs: number;
  state: StaleRowsState;
}): Promise<boolean> {
  for (const row of docs) {
    if (budgetExceeded(startedAt, timeBudgetMs)) return true;
    const outcome = await refreshStaleRow({
      db,
      row,
      fetchFn,
      fetchedAt,
      logger,
    });
    if (outcome.refreshed) state.rowsRefreshed += 1;
    if (outcome.failed) state.errors += 1;
    state.lastId = row.id;
  }
  return false;
}

/** Persist the phase-1 cursor and return the partial result. */
async function stopStaleRows(
  db: Payload,
  state: StaleRowsState
): Promise<StaleRowPhaseResult> {
  const cursor = state.lastId == null ? null : String(state.lastId);
  await saveRefreshCursor(db, cursor);
  return {
    completed: false,
    rowsRefreshed: state.rowsRefreshed,
    errors: state.errors,
    cursor,
  };
}

/** Re-price only stored rows older than the cadence threshold. */
async function refreshStaleRows({
  db,
  thresholdIso,
  cursorId,
  fetchFn,
  fetchedAt,
  logger,
  timeBudgetMs,
  startedAt,
}: {
  db: Payload;
  thresholdIso: string;
  cursorId: number | null;
  fetchFn: typeof fetch;
  fetchedAt: string;
  logger: (message: string) => void;
  timeBudgetMs: number;
  startedAt: number;
}): Promise<StaleRowPhaseResult> {
  const where = buildStaleRowsWhere(thresholdIso, cursorId);
  const state: StaleRowsState = {
    rowsRefreshed: 0,
    errors: 0,
    lastId: cursorId,
  };

  for (;;) {
    if (budgetExceeded(startedAt, timeBudgetMs)) {
      return stopStaleRows(db, state);
    }

    const page = await db.find({
      collection: "product-prices",
      where,
      sort: "id",
      limit: STALE_ROW_PAGE_SIZE,
      depth: 1,
      overrideAccess: true,
    });
    const docs = page.docs as StalePriceRow[];
    if (docs.length === 0) break;

    const stopped = await processStalePage({
      db,
      docs,
      fetchFn,
      fetchedAt,
      logger,
      startedAt,
      timeBudgetMs,
      state,
    });
    if (stopped) return stopStaleRows(db, state);

    await saveRefreshCursor(
      db,
      state.lastId == null ? null : String(state.lastId)
    );
    if (docs.length < STALE_ROW_PAGE_SIZE) break;
  }

  await saveRefreshCursor(db, null);
  return {
    completed: true,
    rowsRefreshed: state.rowsRefreshed,
    errors: state.errors,
    cursor: null,
  };
}

type FromScanResult = {
  completed: boolean;
  productsScanned: number;
  errors: number;
  cursor: string | null;
};

/**
 * Page the variants matrix per product and write the cheapest wholesale price
 * back to the product's `basePrice`. Only the minimum is kept — rows are never
 * stored. Resumes from `productId:offset:minPrice`.
 */
type ScanProductResult = {
  done: boolean;
  minPrice: number | null;
  error: boolean;
  cursor: string | null;
};

/** Page one product's matrix to find its cheapest wholesale price. */
type ScanPageResult = { ok: true; rows: SinaLiteVariantRow[] } | { ok: false };

async function fetchScanPage({
  product,
  variantId,
  offset,
  fetchFn,
  logger,
}: {
  product: ProductForScan;
  variantId: string;
  offset: number;
  fetchFn: typeof fetch;
  logger: (message: string) => void;
}): Promise<ScanPageResult> {
  try {
    const rows = await requestVariantsPage({
      variantId,
      offset,
      fetchFn,
      timeoutMs: SINALITE_VARIANTS_TIMEOUT_MS,
    });
    return { ok: true, rows };
  } catch (error) {
    logger(
      `price refresh: from-price scan failed for product ${product.id} (${variantId}): ${
        error instanceof Error ? error.message : String(error)
      }`
    );
    return { ok: false };
  }
}

function accumulatePageMin(
  rows: SinaLiteVariantRow[],
  seenKeys: Set<string>,
  minPrice: number | null
): { minPrice: number | null; newKeys: number } {
  let newKeys = 0;
  let nextMin = minPrice;
  for (const row of rows) {
    if (!seenKeys.has(row.key)) newKeys += 1;
    seenKeys.add(row.key);
    if (nextMin == null || row.price < nextMin) nextMin = row.price;
  }
  return { minPrice: nextMin, newKeys };
}

async function scanProductFromPrice({
  db,
  product,
  variantId,
  resumeOffset,
  resumeMinPrice,
  fetchFn,
  logger,
  timeBudgetMs,
  startedAt,
}: {
  db: Payload;
  product: ProductForScan;
  variantId: string;
  resumeOffset: number;
  resumeMinPrice: number | null;
  fetchFn: typeof fetch;
  logger: (message: string) => void;
  timeBudgetMs: number;
  startedAt: number;
}): Promise<ScanProductResult> {
  let offset = resumeOffset;
  let minPrice: number | null = resumeMinPrice;
  const seenKeys = new Set<string>();

  for (;;) {
    if (budgetExceeded(startedAt, timeBudgetMs)) {
      return {
        done: false,
        minPrice,
        error: false,
        cursor: formatFromCursor(product.id, offset, minPrice),
      };
    }
    await saveFromCursor(db, formatFromCursor(product.id, offset, minPrice));

    const page = await fetchScanPage({
      product,
      variantId,
      offset,
      fetchFn,
      logger,
    });
    if (!page.ok) {
      return { done: true, minPrice: null, error: true, cursor: null };
    }

    const accumulated = accumulatePageMin(page.rows, seenKeys, minPrice);
    minPrice = accumulated.minPrice;

    if (page.rows.length < SINALITE_VARIANTS_PAGE_SIZE) {
      return { done: true, minPrice, error: false, cursor: null };
    }
    // The live endpoint has been observed to ignore the offset and repeat
    // page 0; stop when a full page contributes no new keys so the scan is
    // finite instead of spinning forever.
    if (accumulated.newKeys === 0) {
      logger(
        `price refresh: from-price scan truncated for product ${product.id} at offset ${offset} (full page repeated with no new keys)`
      );
      return { done: true, minPrice, error: false, cursor: null };
    }
    offset += page.rows.length;
  }
}

/** Write a product's cheapest wholesale price back to `basePrice`. */
async function writeProductMinPrice({
  db,
  productId,
  minPrice,
  logger,
}: {
  db: Payload;
  productId: number;
  minPrice: number;
  logger: (message: string) => void;
}): Promise<boolean> {
  try {
    await db.update({
      collection: "products",
      id: productId,
      data: { basePrice: roundPrice(minPrice) },
      depth: 0,
      overrideAccess: true,
    });
    return true;
  } catch (error) {
    logger(
      `price refresh: from-price write failed for product ${productId}: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
    return false;
  }
}

/** Apply a finished product scan to the run tally (write basePrice). */
async function recordScanOutcome({
  db,
  product,
  outcome,
  logger,
}: {
  db: Payload;
  product: ProductForScan;
  outcome: ScanProductResult;
  logger: (message: string) => void;
}): Promise<{ scanned: number; errors: number }> {
  if (outcome.error) return { scanned: 0, errors: 1 };
  if (outcome.minPrice == null) return { scanned: 0, errors: 0 };
  const wrote = await writeProductMinPrice({
    db,
    productId: product.id,
    minPrice: outcome.minPrice,
    logger,
  });
  return wrote ? { scanned: 1, errors: 0 } : { scanned: 0, errors: 1 };
}

async function scanFromPrices({
  db,
  fetchFn,
  logger,
  timeBudgetMs,
  startedAt,
  resume,
}: {
  db: Payload;
  fetchFn: typeof fetch;
  logger: (message: string) => void;
  timeBudgetMs: number;
  startedAt: number;
  resume: { productId: number | null; offset: number; minPrice: number | null };
}): Promise<FromScanResult> {
  const products = await loadActiveProducts(db);
  const startIndex =
    resume.productId == null
      ? 0
      : products.findIndex((product) => product.id === resume.productId);
  const list = startIndex === -1 ? products : products.slice(startIndex);

  let productsScanned = 0;
  let errors = 0;

  for (let i = 0; i < list.length; i += 1) {
    const product = list[i];
    const isResumeProduct = product.id === resume.productId;
    const outcome = await scanProductFromPrice({
      db,
      product,
      variantId: product.sinaLiteProductId as string,
      resumeOffset: isResumeProduct ? resume.offset : 0,
      resumeMinPrice: isResumeProduct ? resume.minPrice : null,
      fetchFn,
      logger,
      timeBudgetMs,
      startedAt,
    });

    if (!outcome.done) {
      await saveFromCursor(db, outcome.cursor);
      return {
        completed: false,
        productsScanned,
        errors,
        cursor: outcome.cursor,
      };
    }

    const tally = await recordScanOutcome({ db, product, outcome, logger });
    productsScanned += tally.scanned;
    errors += tally.errors;

    const next = list[i + 1];
    await saveFromCursor(db, next ? formatFromCursor(next.id, 0, null) : null);
  }

  return { completed: true, productsScanned, errors, cursor: null };
}

function isResuming(settings: PricingRefreshSettings): boolean {
  return (
    settings.priceRefreshCursor != null || settings.priceFromCursor != null
  );
}

type RefreshCounts = {
  rowsRefreshed: number;
  refreshErrors: number;
  productsScanned: number;
  scanErrors: number;
};

function partialRefreshResult(
  counts: RefreshCounts,
  cursor: string | null,
  fromCursor: string | null
): Extract<RefreshProductPricesResult, { skipped: false }> {
  return {
    skipped: false,
    completed: false,
    ...counts,
    cursor,
    fromCursor,
    summary: formatRefreshSummary(counts),
    lastPriceRefreshAt: null,
  };
}

/**
 * Refresh the SinaLite price cache.
 *
 * See the module docblock for cadence, batching, cursors and override
 * invariants.
 */
export async function refreshProductPrices(
  options: RefreshProductPricesOptions = {}
): Promise<RefreshProductPricesResult> {
  const now = options.now ?? new Date();
  const fetchFn = options.fetchFn ?? fetch;
  const logger = options.logger ?? defaultLogger;
  const timeBudgetMs = options.timeBudgetMs ?? DEFAULT_REFRESH_BUDGET_MS;
  const db = options.payload ?? (await getPayload({ config }));

  const settings = (await db.findGlobal({
    slug: "pricing",
    depth: 0,
    overrideAccess: true,
  })) as PricingRefreshSettings;

  if (!(options.force || isResuming(settings))) {
    const cadence = evaluateRefreshCadence({
      now,
      lastRefreshAt: settings.lastPriceRefreshAt,
      refreshDays: settings.priceRefreshDays,
    });
    if (!cadence.due) {
      return { skipped: true, reason: cadence.reason };
    }
  }

  const startedAt = Date.now();
  const fetchedAt = now.toISOString();
  const thresholdIso = new Date(
    now.getTime() - resolvePriceRefreshDays(settings.priceRefreshDays) * DAY_MS
  ).toISOString();

  const counts: RefreshCounts = {
    rowsRefreshed: 0,
    refreshErrors: 0,
    productsScanned: 0,
    scanErrors: 0,
  };

  // Run both phases each invocation with independent budget shares so a large
  // phase-1 backlog cannot starve the from-price scan. Each phase persists its
  // own cursor and the next cron continues whichever one is still in progress.
  const phase1StartedAt = Date.now();
  const phase1BudgetMs = Math.floor(timeBudgetMs / 2);
  const phase1 = await refreshStaleRows({
    db,
    thresholdIso,
    cursorId: parseCursorId(settings.priceRefreshCursor),
    fetchFn,
    fetchedAt,
    logger,
    timeBudgetMs: phase1BudgetMs,
    startedAt: phase1StartedAt,
  });
  counts.rowsRefreshed = phase1.rowsRefreshed;
  counts.refreshErrors = phase1.errors;

  const phase2StartedAt = Date.now();
  const phase2BudgetMs = Math.max(
    0,
    timeBudgetMs - (phase2StartedAt - startedAt)
  );
  const phase2 = await scanFromPrices({
    db,
    fetchFn,
    logger,
    timeBudgetMs: phase2BudgetMs,
    startedAt: phase2StartedAt,
    resume: parseFromCursor(settings.priceFromCursor),
  });
  counts.productsScanned = phase2.productsScanned;
  counts.scanErrors = phase2.errors;

  if (!(phase1.completed && phase2.completed)) {
    return partialRefreshResult(counts, phase1.cursor, phase2.cursor);
  }

  const summary = formatRefreshSummary(counts);
  await db.updateGlobal({
    slug: "pricing",
    data: {
      priceRefreshCursor: null,
      priceFromCursor: null,
      lastPriceRefreshAt: fetchedAt,
      lastPriceRefreshSummary: summary,
    },
    overrideAccess: true,
  });

  return {
    skipped: false,
    completed: true,
    ...counts,
    cursor: null,
    fromCursor: null,
    summary,
    lastPriceRefreshAt: fetchedAt,
  };
}
