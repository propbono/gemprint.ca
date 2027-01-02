/**
 * Shared write-through quote service (server-only).
 *
 * `product-prices` is a **sparse** cache, not a full mirror of the SinaLite
 * matrix: a row is written the first time a combination is actually quoted and
 * is then served from Payload on every later lookup. A missing combination
 * never means "no price" — it is quoted once through SinaLite
 * `POST /price/{id}/6`, stored, and returned. `priceOverride` always wins and
 * is never overwritten by the write path. The public read path also reads
 * through the shared Upstash row cache (`cache.ts`); checkout/authority reads
 * pass `useSharedCache: false` and read the DB directly.
 *
 * `resolveCombinationRetailPrice` is the single algorithm shared by the
 * storefront price endpoint, the checkout re-quote, the manual-order server
 * recompute and the guarded admin quote endpoint. It is side-effect free
 * except for its injected Payload / SinaLite / cache dependencies, so the
 * whole thing is unit-testable without a database or network.
 */

import { type Payload, getPayload } from "payload";
import config from "../../../payload.config";
import { getProductPriceRows } from "../payload-data";
import {
  createPriceCache,
  fetchSinaLitePrice,
  priceCacheKey,
} from "../sinalite";
import { computeStorefrontPrice } from "../storefront";
import { type PriceRowsCache, sharedPriceRowsCache } from "./cache";
import { resolvePriceRefreshDays } from "./refresh";
import {
  type OptionGroupLike,
  type ResolvedOptionLabel,
  type StoredPriceRow,
  canonicalOptionIds,
  effectiveRowMarkup,
  findStoredPriceRow,
  formatOptionDisplayLabel,
  hasManualPriceOverride,
  hasMarkupOverride,
  optionIdsKey,
  resolveOptionLabels,
  rowRetailPrice,
} from "./storefront-prices";

const DAY_MS = 24 * 60 * 60 * 1000;

/** A stored `product-prices` row with the fields the quote service needs. */
export type QuotePriceRow = StoredPriceRow;

export type QuoteSource = "override" | "cache" | "sina" | null;

export type ResolveCombinationResult = {
  /** Final retail total price for the quantity break, or `null` when SinaLite cannot price it. */
  price: number | null;
  source: QuoteSource;
  /** True when a brand-new `product-prices` row was written by this call. */
  recorded?: boolean;
};

export type PersistPriceRowInput =
  | {
      mode: "insert";
      productId: number;
      key: string;
      optionIds: number[];
      basePrice: number;
      fetchedAt: string;
      optionLabels: ResolvedOptionLabel[];
      displayLabel: string | null;
      productName: string | null;
    }
  | {
      mode: "refresh";
      rowId: number | string;
      basePrice: number;
      fetchedAt: string;
      optionLabels?: ResolvedOptionLabel[];
      displayLabel?: string | null;
      productName?: string | null;
    };

export type QuoteDeps = {
  /** Payload local-API instance; defaults to a fresh `getPayload`. */
  payload?: Payload;
  fetchSinaLitePrice?: typeof fetchSinaLitePrice;
  getPriceRows?: (productId: number) => Promise<QuotePriceRow[]>;
  persistPriceRow?: (
    input: PersistPriceRowInput
  ) => Promise<QuotePriceRow | null>;
  /** In-process single-flight cache (defaults to a module-level instance). */
  cache?: ReturnType<typeof createPriceCache>;
  /** Shared Upstash row cache (defaults to the module-level instance). */
  sharedCache?: PriceRowsCache;
  logger?: (message: string) => void;
};

export type ResolveCombinationInput = {
  product: {
    id: number;
    sinaLiteProductId: string;
    /** Product name stored on the row for admin search/filtering. */
    name?: string | null;
    /** Used to resolve human-readable option labels on stored rows. */
    optionGroups?: OptionGroupLike[] | null;
  };
  optionIds: number[];
  markup: number;
  now?: Date;
  /** Cadence (1/3/7) for the stale-row self-heal; defaults to 1 day. */
  priceRefreshDays?: unknown;
  /**
   * Read through the shared Upstash row cache (default true). Checkout and
   * other authority paths pass `false` so they always read Payload directly.
   */
  useSharedCache?: boolean;
  deps?: QuoteDeps;
};

type ResolvedDeps = {
  fetchPrice: typeof fetchSinaLitePrice;
  getRows: (productId: number) => Promise<QuotePriceRow[]>;
  persist: (input: PersistPriceRowInput) => Promise<QuotePriceRow | null>;
  cache: ReturnType<typeof createPriceCache>;
  logger: (message: string) => void;
};

function round2dp(value: number): number {
  return Math.round(value * 100) / 100;
}

function toValidDate(value: string | Date | null | undefined): Date | null {
  if (value == null) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * True when a row is older than the configured cadence. Manually fixed retail
 * prices never expire; rows with a per-row markupOverride still self-heal their
 * wholesale basePrice (and re-derive priceOverride from the markup on save).
 */
function isStaleRow(
  row: QuotePriceRow,
  priceRefreshDays: unknown,
  now: Date
): boolean {
  if (hasManualPriceOverride(row)) return false;
  if (row.manuallyEdited === true && !hasMarkupOverride(row)) return false;
  const fetchedAt = toValidDate(row.fetchedAt);
  if (!fetchedAt) return false;
  const days = resolvePriceRefreshDays(priceRefreshDays);
  return now.getTime() - fetchedAt.getTime() >= days * DAY_MS;
}

function defaultLogger(message: string): void {
  process.stderr.write(`${message}\n`);
}

/** Module-level single-flight + short-TTL cache for live SinaLite quotes. */
const livePriceCache = createPriceCache();

/** Resolve the combination's human-readable labels from the product's groups. */
function labelsForCombination(
  product: ResolveCombinationInput["product"],
  optionIds: number[]
): { optionLabels: ResolvedOptionLabel[]; displayLabel: string | null } {
  const optionLabels = resolveOptionLabels(product.optionGroups, optionIds);
  return {
    optionLabels,
    displayLabel: formatOptionDisplayLabel(optionLabels),
  };
}

/** The price-row write payload shared by insert, conflict-update and refresh. */
function priceRowWriteData(input: PersistPriceRowInput): {
  basePrice: number;
  fetchedAt: string;
  optionLabels?: ResolvedOptionLabel[];
  displayLabel?: string | null;
  productName?: string | null;
} {
  return {
    basePrice: input.basePrice,
    fetchedAt: input.fetchedAt,
    ...(input.optionLabels !== undefined
      ? { optionLabels: input.optionLabels }
      : {}),
    ...(input.displayLabel !== undefined
      ? { displayLabel: input.displayLabel }
      : {}),
    ...(input.productName !== undefined
      ? { productName: input.productName }
      : {}),
  };
}

function productNameFor(
  product: ResolveCombinationInput["product"]
): string | null {
  const name = typeof product.name === "string" ? product.name.trim() : "";
  return name === "" ? null : name;
}

/**
 * Default persist: insert a fresh row (handling the `(product, key)` unique
 * race by re-reading + updating on conflict, never touching an operator
 * override), or refresh `basePrice`/`fetchedAt` (and labels when resolved) on
 * an existing row.
 */
async function defaultPersistPriceRow(
  payload: Payload | undefined,
  input: PersistPriceRowInput
): Promise<QuotePriceRow | null> {
  const db = payload ?? (await getPayload({ config }));
  if (input.mode === "refresh") {
    try {
      return (await db.update({
        collection: "product-prices",
        id: input.rowId,
        data: priceRowWriteData(input),
        depth: 0,
        overrideAccess: true,
      })) as QuotePriceRow;
    } catch {
      return null;
    }
  }

  try {
    return (await db.create({
      collection: "product-prices",
      data: {
        product: input.productId,
        key: input.key,
        optionIds: input.optionIds,
        ...priceRowWriteData(input),
      },
      depth: 0,
      overrideAccess: true,
    })) as QuotePriceRow;
  } catch {
    return resolveInsertConflict(db, input);
  }
}

/** Re-read the row on a `(product, key)` race and refresh it unless manual. */
async function resolveInsertConflict(
  db: Payload,
  input: Extract<PersistPriceRowInput, { mode: "insert" }>
): Promise<QuotePriceRow | null> {
  try {
    const found = await db.find({
      collection: "product-prices",
      where: {
        product: { equals: input.productId },
        key: { equals: input.key },
      },
      depth: 0,
      limit: 1,
      overrideAccess: true,
    });
    const existing = found.docs[0] as QuotePriceRow & { id: number | string };
    if (!existing) return null;
    if (existing.manuallyEdited === true || existing.priceOverride != null) {
      return existing;
    }
    return (await db.update({
      collection: "product-prices",
      id: existing.id,
      data: { ...priceRowWriteData(input), optionIds: input.optionIds },
      depth: 0,
      overrideAccess: true,
    })) as QuotePriceRow;
  } catch {
    return null;
  }
}

async function readRowsFromDatabase(
  payload: Payload | undefined,
  productId: number
): Promise<QuotePriceRow[]> {
  if (payload) {
    const result = await payload.find({
      collection: "product-prices",
      where: { product: { equals: productId } },
      depth: 0,
      pagination: false,
      overrideAccess: true,
    });
    return result.docs as QuotePriceRow[];
  }
  return getProductPriceRows(productId, true);
}

async function loadRowsForProduct(
  payload: Payload | undefined,
  productId: number,
  cache: PriceRowsCache | null
): Promise<QuotePriceRow[]> {
  let version: string | null = null;
  if (cache) {
    const lookup = await cache.lookup(productId).catch(
      () =>
        ({
          hit: false,
          version: null,
        }) as const
    );
    if (lookup.hit) return lookup.rows as QuotePriceRow[];
    version = lookup.version;
  }
  let rows: QuotePriceRow[];
  try {
    rows = await readRowsFromDatabase(payload, productId);
  } catch (error) {
    if (payload) throw error;
    return [];
  }
  if (cache && version != null) {
    await cache.store(productId, version, rows).catch(() => {});
  }
  return rows;
}

/**
 * Request/batch-scoped row loader: the first call for a product starts the
 * query, later calls (e.g. one per quantity tier in a batch quote) share the
 * same promise so a product's rows are read once per request instead of once
 * per tier. Create one per batch request and pass it as `deps.getPriceRows`.
 *
 * The public read path reads through the shared Upstash row cache first; an
 * explicit Payload client (admin/authority paths) or `useSharedCache: false`
 * reads the DB directly.
 */
export function createRequestPriceRowLoader(
  options: {
    payload?: Payload;
    sharedCache?: PriceRowsCache;
    useSharedCache?: boolean;
  } = {}
): (productId: number) => Promise<QuotePriceRow[]> {
  const pending = new Map<number, Promise<QuotePriceRow[]>>();
  const useSharedCache =
    options.useSharedCache !== false && options.payload === undefined;
  const cache = useSharedCache
    ? (options.sharedCache ?? sharedPriceRowsCache)
    : null;
  return (productId: number): Promise<QuotePriceRow[]> => {
    const existing = pending.get(productId);
    if (existing) return existing;
    const load = loadRowsForProduct(options.payload, productId, cache);
    pending.set(productId, load);
    return load;
  };
}

function resolveDeps(
  deps: QuoteDeps | undefined,
  useSharedCache: boolean
): ResolvedDeps {
  const payload = deps?.payload;
  const defaultGetRows = createRequestPriceRowLoader({
    payload,
    sharedCache: deps?.sharedCache,
    useSharedCache,
  });
  return {
    fetchPrice: deps?.fetchSinaLitePrice ?? fetchSinaLitePrice,
    getRows: deps?.getPriceRows ?? defaultGetRows,
    persist:
      deps?.persistPriceRow ??
      ((input) => defaultPersistPriceRow(payload, input)),
    cache: deps?.cache ?? livePriceCache,
    logger: deps?.logger ?? defaultLogger,
  };
}

/** One single-flight live SinaLite quote, cached in-process. */
function makeLiveQuote(
  deps: ResolvedDeps,
  product: { id: number; sinaLiteProductId: string },
  optionIds: number[]
): () => Promise<number | null> {
  return () =>
    deps.cache.getOrFetch(
      priceCacheKey(product.sinaLiteProductId, optionIds),
      () => deps.fetchPrice(product.sinaLiteProductId, optionIds)
    );
}

/**
 * Price from an existing stored row, or `null` when the row carries no usable
 * price (the caller then falls through to the miss path).
 */
async function resolveExistingRow(
  row: QuotePriceRow,
  input: ResolveCombinationInput,
  deps: ResolvedDeps,
  now: Date,
  fetchedAt: string,
  liveQuote: () => Promise<number | null>
): Promise<ResolveCombinationResult | null> {
  const storedRetail = rowRetailPrice(row, input.markup);
  if (storedRetail == null) return null;

  if (hasManualPriceOverride(row)) {
    return { price: storedRetail, source: "override", recorded: false };
  }
  if (!isStaleRow(row, input.priceRefreshDays, now)) {
    return { price: storedRetail, source: "cache", recorded: false };
  }

  const freshBase = await liveQuote();
  if (freshBase == null) {
    return { price: storedRetail, source: "cache", recorded: false };
  }

  const labels = labelsForCombination(input.product, input.optionIds);
  const productName = productNameFor(input.product);
  const updated = await deps.persist({
    mode: "refresh",
    rowId: row.id as number | string,
    basePrice: round2dp(freshBase),
    fetchedAt,
    ...(labels.optionLabels.length > 0
      ? {
          optionLabels: labels.optionLabels,
          displayLabel: labels.displayLabel,
        }
      : {}),
    ...(productName != null ? { productName } : {}),
  });
  if (!updated) {
    deps.logger(
      `price quote: stale refresh failed to persist for product ${input.product.id}`
    );
    return { price: storedRetail, source: "cache", recorded: false };
  }
  return {
    price: computeStorefrontPrice(
      freshBase,
      effectiveRowMarkup(row, input.markup)
    ),
    source: "cache",
    recorded: false,
  };
}

/** Quote + persist a combination with no stored row. */
async function resolveMiss(
  input: ResolveCombinationInput,
  deps: ResolvedDeps,
  fetchedAt: string,
  liveQuote: () => Promise<number | null>
): Promise<ResolveCombinationResult> {
  const liveBase = await liveQuote();
  if (liveBase == null) {
    return { price: null, source: null, recorded: false };
  }

  const key = optionIdsKey(input.optionIds);
  const labels = labelsForCombination(input.product, input.optionIds);
  const persisted = await deps.persist({
    mode: "insert",
    productId: input.product.id,
    key,
    optionIds: canonicalOptionIds(input.optionIds),
    basePrice: round2dp(liveBase),
    fetchedAt,
    optionLabels: labels.optionLabels,
    displayLabel: labels.displayLabel ?? key,
    productName: productNameFor(input.product),
  });

  const storedRetail = persisted
    ? rowRetailPrice(persisted, input.markup)
    : null;
  const hasOverride =
    persisted != null &&
    persisted.priceOverride != null &&
    Number.isFinite(persisted.priceOverride);

  return {
    price: storedRetail ?? computeStorefrontPrice(liveBase, input.markup),
    source: hasOverride ? "override" : "sina",
    recorded: persisted != null,
  };
}

/**
 * Resolve the final retail price for one (product × option combination).
 *
 * - A stored row with an operator `priceOverride` wins as-is (`source:
 *   "override"`).
 * - A stored row without an override is served from the cache (`source:
 *   "cache"`) using the row's `markupOverride` ahead of the product markup;
 *   when it is older than `priceRefreshDays`, it self-heals through a
 *   single-flight live SinaLite quote and only `basePrice`/`fetchedAt` (plus
 *   labels/product name when resolved) are updated (the overrides are never
 *   touched).
 * - No row → one live SinaLite quote (`source: "sina"`), inserted as a new
 *   sparse row (a `(product, key)` race is resolved by re-reading/updating).
 * - An unpriceable combination returns `{ price: null, source: null }`.
 */
export async function resolveCombinationRetailPrice(
  input: ResolveCombinationInput
): Promise<ResolveCombinationResult> {
  const now = input.now ?? new Date();
  const fetchedAt = now.toISOString();
  const deps = resolveDeps(input.deps, input.useSharedCache !== false);
  const liveQuote = makeLiveQuote(deps, input.product, input.optionIds);

  const rows = await deps.getRows(input.product.id);
  const row = findStoredPriceRow(rows, input.optionIds);

  if (row) {
    const resolved = await resolveExistingRow(
      row,
      input,
      deps,
      now,
      fetchedAt,
      liveQuote
    );
    if (resolved) return resolved;
  }

  return resolveMiss(input, deps, fetchedAt, liveQuote);
}
