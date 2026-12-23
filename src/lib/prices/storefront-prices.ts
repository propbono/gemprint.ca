/**
 * Pure storefront pricing helpers over Payload's stored SinaLite price matrix
 * (`product-prices`).
 *
 * These functions are side-effect free (no Payload, no SinaLite, no database)
 * so they can be unit-tested in isolation. The Payload reads live in
 * `src/lib/payload-data.ts` (`getProductPriceRows`,
 * `getProductPriceRowsForProducts`); the price endpoint, checkout re-quote and
 * catalogue builders wire those rows into the helpers here.
 *
 * Retail price rules:
 * - `priceOverride` is an operator-set **final retail unit price** — it wins
 *   as-is and is never multiplied by the markup.
 * - Otherwise retail = `computeStorefrontPrice(basePrice, markup)` where
 *   `markup = resolveMarkup(product.markup, defaultMarkup)`.
 * - A combination matches a stored row by the **set** of option ids (array
 *   order does not matter).
 */

import {
  type StorefrontProduct,
  computeStorefrontPrice,
  productFromPrice,
  resolveMarkup,
} from "../storefront";

/** The subset of a `product-prices` row the storefront pricing needs. */
export type StoredPriceRow = {
  optionIds?: unknown;
  key?: string | null;
  basePrice?: number | null;
  priceOverride?: number | null;
};

function normalizeOptionIdList(input: unknown): number[] {
  if (!Array.isArray(input)) return [];
  return canonicalOptionIds(
    input
      .map((value) => Number(value))
      .filter((value) => Number.isInteger(value))
  );
}

function optionIdsFromKey(key: string | null | undefined): number[] {
  if (typeof key !== "string" || key.trim() === "") return [];
  return canonicalOptionIds(
    key
      .split("-")
      .map((part) => Number(part))
      .filter((value) => Number.isInteger(value))
  );
}

/** Deduplicated, ascending option ids — the canonical set representation. */
export function canonicalOptionIds(optionIds: number[]): number[] {
  return [...new Set(optionIds.filter((id) => Number.isInteger(id)))].sort(
    (a, b) => a - b
  );
}

/** Stable string key for a set of option ids (order-independent matching). */
export function optionIdsKey(optionIds: number[]): string {
  return canonicalOptionIds(optionIds).join("-");
}

/**
 * The option ids of a stored row: prefers the structured `optionIds` JSON
 * field, falling back to parsing the SinaLite `key` string (`4-5-30-...`).
 */
export function rowOptionIds(row: StoredPriceRow): number[] {
  const fromArray = normalizeOptionIdList(row.optionIds);
  if (fromArray.length > 0) return fromArray;
  return optionIdsFromKey(row.key);
}

/** True when a row's option ids match the combination as a set. */
export function rowMatchesOptionIds(
  row: StoredPriceRow,
  optionIds: number[]
): boolean {
  const target = optionIdsKey(optionIds);
  if (target === "") return false;
  return optionIdsKey(rowOptionIds(row)) === target;
}

/**
 * Retail price for one stored row: `priceOverride` wins untouched (it is a
 * final retail price, never multiplied by markup), otherwise
 * `round(basePrice × markup)`. Returns `null` when the row carries no usable
 * price.
 */
export function rowRetailPrice(
  row: StoredPriceRow,
  markup: number
): number | null {
  const override = row.priceOverride;
  if (override != null && Number.isFinite(override)) return override;
  const base = row.basePrice;
  if (base == null || !Number.isFinite(base)) return null;
  return computeStorefrontPrice(base, markup);
}

/** Find the stored row matching a combination by option-id set, or `null`. */
export function findStoredPriceRow<T extends StoredPriceRow>(
  rows: T[] | null | undefined,
  optionIds: number[]
): T | null {
  if (!rows || rows.length === 0) return null;
  const target = optionIdsKey(optionIds);
  if (target === "") return null;
  return rows.find((row) => optionIdsKey(rowOptionIds(row)) === target) ?? null;
}

/**
 * Retail price for one combination from stored rows, or `null` when no stored
 * row matches (the caller then falls back to the live SinaLite quote).
 */
export function storedCombinationPrice(
  rows: StoredPriceRow[] | null | undefined,
  optionIds: number[],
  markup: number
): number | null {
  const row = findStoredPriceRow(rows, optionIds);
  if (!row) return null;
  return rowRetailPrice(row, markup);
}

/** Cheapest retail price across a product's stored rows, or `null`. */
export function cheapestStoredRetailPrice(
  rows: StoredPriceRow[] | null | undefined,
  markup: number
): number | null {
  if (!rows || rows.length === 0) return null;
  let cheapest: number | null = null;
  for (const row of rows) {
    const price = rowRetailPrice(row, markup);
    if (price != null && (cheapest == null || price < cheapest)) {
      cheapest = price;
    }
  }
  return cheapest;
}

/**
 * A product's "From $X" price: the cheapest stored retail price when the
 * product has stored rows, falling back to the legacy
 * `basePrice × markup` (`productFromPrice`) before the first refresh.
 */
export function productFromPriceWithRows(
  product: Pick<StorefrontProduct, "basePrice" | "markup">,
  rows: StoredPriceRow[] | null | undefined,
  defaultMarkup: number
): number | null {
  const markup = resolveMarkup(product.markup, defaultMarkup);
  const cheapest = cheapestStoredRetailPrice(rows, markup);
  if (cheapest != null) return cheapest;
  return productFromPrice(product, defaultMarkup);
}
