/**
 * Pure storefront pricing helpers over Payload's sparse SinaLite price cache
 * (`product-prices`).
 *
 * These functions are side-effect free (no Payload, no SinaLite, no database)
 * so they can be unit-tested in isolation. The Payload read lives in
 * `src/lib/payload-data.ts` (`getProductPriceRows`); the write-through quote
 * service (`src/lib/prices/quote.ts`) wires those rows into these helpers.
 *
 * Retail price rules:
 * - `priceOverride` is an operator-set **final retail unit price** — it wins
 *   as-is and is never multiplied by the markup.
 * - Otherwise retail = `computeStorefrontPrice(basePrice, markup)` where the
 *   row's `markupOverride` wins over the product markup
 *   (`resolveMarkup(product.markup, defaultMarkup)`).
 * - A combination matches a stored row by the **set** of option ids (array
 *   order does not matter).
 */

import { computeStorefrontPrice } from "../storefront";

/** The subset of a `product-prices` row the storefront pricing needs. */
export type StoredPriceRow = {
  id?: number | string;
  optionIds?: unknown;
  key?: string | null;
  basePrice?: number | null;
  /** Per-row markup override; wins over the product/global markup. */
  markupOverride?: number | null;
  priceOverride?: number | null;
  manuallyEdited?: boolean | null;
  fetchedAt?: string | Date | null;
  /** Human-readable labels resolved at write time (absent on older rows). */
  optionLabels?: unknown;
  /** Human-readable one-line summary of the option labels (absent on older rows). */
  displayLabel?: string | null;
  /** Product name snapshot for admin search/filtering (absent on older rows). */
  productName?: string | null;
};

/** A product's option-group shape needed to resolve stored option labels. */
export type OptionGroupLike = {
  group?: string | null;
  label?: string | null;
  values?:
    | {
        optionId?: number | null;
        value?: string | null;
      }[]
    | null;
};

/** One human-readable option label stored on a `product-prices` row. */
export type ResolvedOptionLabel = {
  group: string;
  label: string;
  optionId: number;
  value: string;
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
 * The option ids of a stored row: parses the canonical SinaLite `key` string
 * (`4-5-30-...`), falling back to the structured `optionIds` JSON field.
 */
export function rowOptionIds(row: StoredPriceRow): number[] {
  const fromKey = optionIdsFromKey(row.key);
  if (fromKey.length > 0) return fromKey;
  return normalizeOptionIdList(row.optionIds);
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

/** The row's own positive markupOverride, or null when unset/invalid. */
export function rowMarkupOverride(
  row: Pick<StoredPriceRow, "markupOverride">
): number | null {
  const override = row.markupOverride;
  return override != null && Number.isFinite(override) && override > 0
    ? override
    : null;
}

/** True when the row carries its own per-combination markup. */
export function hasMarkupOverride(
  row: Pick<StoredPriceRow, "markupOverride">
): boolean {
  return rowMarkupOverride(row) != null;
}

/**
 * True when the row's `priceOverride` is a manually fixed final retail price
 * (no per-row markup driving it). Rows with a markupOverride keep priceOverride
 * as a derived display value that sync/self-heal can recalculate.
 */
export function hasManualPriceOverride(
  row: Pick<StoredPriceRow, "priceOverride" | "markupOverride">
): boolean {
  return (
    row.priceOverride != null &&
    Number.isFinite(row.priceOverride) &&
    rowMarkupOverride(row) == null
  );
}

/**
 * The markup that applies to a stored row: the row's own `markupOverride`
 * when set (positive finite number), otherwise the product/global `markup`.
 */
export function effectiveRowMarkup(
  row: Pick<StoredPriceRow, "markupOverride">,
  markup: number
): number {
  return rowMarkupOverride(row) ?? markup;
}

/**
 * Retail price for one stored row: `priceOverride` wins untouched (it is a
 * final retail price, never multiplied by markup), otherwise
 * `round(basePrice × effectiveRowMarkup)`. Returns `null` when the row carries
 * no usable price.
 */
export function rowRetailPrice(
  row: StoredPriceRow,
  markup: number
): number | null {
  const override = row.priceOverride;
  if (override != null && Number.isFinite(override)) return override;
  const base = row.basePrice;
  if (base == null || !Number.isFinite(base)) return null;
  return computeStorefrontPrice(base, effectiveRowMarkup(row, markup));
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

function collectGroupOptionLabels(
  group: OptionGroupLike,
  wanted: Set<number>,
  seen: Set<number>,
  labels: ResolvedOptionLabel[]
): void {
  const groupKey = typeof group?.group === "string" ? group.group.trim() : "";
  if (!groupKey) return;
  const groupLabel =
    typeof group.label === "string" && group.label.trim() !== ""
      ? group.label.trim()
      : groupKey;
  for (const option of group.values ?? []) {
    const optionId = Number(option?.optionId);
    if (!Number.isInteger(optionId)) continue;
    if (!wanted.has(optionId)) continue;
    if (seen.has(optionId)) continue;
    const value = typeof option.value === "string" ? option.value.trim() : "";
    seen.add(optionId);
    labels.push({
      group: groupKey,
      label: groupLabel,
      optionId,
      value: value || String(optionId),
    });
  }
}

/**
 * Resolve SinaLite option ids to human-readable labels from a product's
 * `optionGroups` (group label + option value), in the product's group order.
 * Unknown ids are skipped; an empty list means the product carries no option
 * metadata for those ids (callers fall back to the raw option key).
 */
export function resolveOptionLabels(
  optionGroups: OptionGroupLike[] | null | undefined,
  optionIds: number[]
): ResolvedOptionLabel[] {
  const wanted = new Set(canonicalOptionIds(optionIds));
  if (wanted.size === 0) return [];
  const labels: ResolvedOptionLabel[] = [];
  const seen = new Set<number>();
  for (const group of optionGroups ?? []) {
    collectGroupOptionLabels(group, wanted, seen, labels);
  }
  return labels;
}

/** One-line summary of resolved option labels, e.g. "Size: 3.5 x 2, Quantity: 250". */
export function formatOptionDisplayLabel(
  labels: ResolvedOptionLabel[]
): string | null {
  if (labels.length === 0) return null;
  return labels.map((label) => `${label.label}: ${label.value}`).join(", ");
}

/**
 * Derive the stored human-readable label fields for a price row from its
 * product's option groups + product name. Used on write paths and when
 * regenerating labels for legacy rows.
 */
export function derivePriceRowLabels(
  product:
    | {
        name?: string | null;
        optionGroups?: OptionGroupLike[] | null;
      }
    | null
    | undefined,
  optionIds: number[],
  key?: string | null
): {
  optionLabels: ResolvedOptionLabel[];
  displayLabel: string | null;
  productName: string | null;
} {
  const optionLabels = resolveOptionLabels(product?.optionGroups, optionIds);
  const display = formatOptionDisplayLabel(optionLabels);
  const fallbackKey =
    typeof key === "string" && key.trim() !== "" ? key.trim() : null;
  const name = typeof product?.name === "string" ? product.name.trim() : "";
  return {
    optionLabels,
    displayLabel: display ?? fallbackKey,
    productName: name === "" ? null : name,
  };
}
