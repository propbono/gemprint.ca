/**
 * Pure helpers behind the per-product admin **Prices** view
 * (`src/components/admin/ProductPricesView.tsx`).
 *
 * The view is a readable price sheet for one product's stored
 * `product-prices` rows. These helpers keep the resolution order and markup
 * math identical to the storefront/checkout authority
 * (`src/lib/prices/storefront-prices.ts`) and are side-effect free so the
 * server view, the client panel, the admin endpoints and the tests all share
 * one implementation.
 *
 * Resolution order (unchanged):
 *   1. `priceOverride` — operator-set final retail price, wins as-is;
 *   2. `markupOverride` — per-row markup;
 *   3. product `markup`;
 *   4. `pricing.defaultMarkup` global fallback.
 * The effective markup shown next to a row is always recalculated from the
 * resulting price: `ourPrice / sinaBasePrice`.
 *
 * Price setup per row (or bulk by option-value filter) is an exclusive choice:
 *   - `default`: clear both overrides → follow the product's general markup;
 *   - `markup`: set `markupOverride` and clear `priceOverride`;
 *   - `manual`: set `priceOverride` and clear `markupOverride`.
 */

import {
  type OptionSelection,
  type PriceableProduct,
  completeSelection,
  selectedOptionIdsFromSelection,
} from "../order-items";
import { resolveMarkup } from "../storefront";
import {
  type ResolvedOptionLabel,
  type StoredPriceRow,
  canonicalOptionIds,
  effectiveRowMarkup,
  formatOptionDisplayLabel,
  hasManualPriceOverride,
  rowMarkupOverride,
  rowOptionIds,
  rowRetailPrice,
} from "./storefront-prices";

/** Raw, serialisable price-row fields the admin view works with. */
export type AdminPriceRowInput = {
  id: number | string;
  key: string;
  optionIds: number[];
  optionLabels: ResolvedOptionLabel[];
  displayLabel: string;
  basePrice: number | null;
  markupOverride: number | null;
  priceOverride: number | null;
  fetchedAt: string | null;
};

export type AdminOptionValue = { optionId: number; value: string };
export type AdminOptionGroup = {
  group: string;
  label: string | null;
  values: AdminOptionValue[];
};

/** The serialisable product shape handed to the Prices view panel. */
export type AdminViewProduct = {
  id: number;
  name: string;
  active: boolean;
  markup: number | null;
  minQuantity: number | null;
  maxQuantity: number | null;
  optionGroups: AdminOptionGroup[];
};

/** Which rule decides a row's retail price. */
export type AdminPriceSource =
  | "manual"
  | "row-markup"
  | "product-markup"
  | "global-markup";

/** A stored row plus the readable pricing columns shown in the view. */
export type AdminPriceViewRow = AdminPriceRowInput & {
  source: AdminPriceSource;
  /** Markup that applies when the row is not on a manual price. */
  appliedMarkup: number | null;
  /** Final retail price (manual override, or rounded base × markup). */
  retailPrice: number | null;
  /** Recalculated `retailPrice / basePrice` (4dp), or null when unknown. */
  effectiveMarkup: number | null;
};

export type AdminPriceRowContext = {
  productMarkup?: number | null;
  defaultMarkup: number;
};

/** Exclusive price-setup choice for a row (or a bulk selection of rows). */
export type PriceSetupChange =
  | { mode: "default" }
  | { mode: "markup"; markup: number }
  | { mode: "manual"; price: number };

/**
 * Option-value filter for bulk apply: each key is an option group key and its
 * value is the option ids selected in that group. A row matches when, for
 * every constrained group, it contains at least one of the selected ids.
 */
export type OptionValueFilter = Record<string, number[]>;

export type PriceSetupPreviewRow = {
  rowId: number | string;
  label: string;
  beforeRetailPrice: number | null;
  afterRetailPrice: number | null;
  beforeEffectiveMarkup: number | null;
  afterEffectiveMarkup: number | null;
  beforeSource: AdminPriceSource;
  afterSource: AdminPriceSource;
};

export type PriceSetupPreview = {
  matchedIds: (number | string)[];
  matchedCount: number;
  rows: PriceSetupPreviewRow[];
};

function finiteNumberOrNull(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function normalizeOptionLabels(raw: unknown): ResolvedOptionLabel[] {
  if (!Array.isArray(raw)) return [];
  const labels: ResolvedOptionLabel[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const optionId = Number(record.optionId);
    if (!Number.isInteger(optionId)) continue;
    const group = typeof record.group === "string" ? record.group.trim() : "";
    const label =
      typeof record.label === "string" && record.label.trim() !== ""
        ? record.label.trim()
        : group;
    const value =
      typeof record.value === "string" && record.value.trim() !== ""
        ? record.value.trim()
        : String(optionId);
    if (!group) continue;
    labels.push({ group, label, optionId, value });
  }
  return labels;
}

function normalizeTimestamp(value: unknown): string | null {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  if (typeof value === "string" && value.trim() !== "") return value;
  return null;
}

function normalizeOptionGroups(raw: unknown): AdminOptionGroup[] {
  if (!Array.isArray(raw)) return [];
  const groups: AdminOptionGroup[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const group = typeof record.group === "string" ? record.group.trim() : "";
    if (!group) continue;
    const label =
      typeof record.label === "string" && record.label.trim() !== ""
        ? record.label.trim()
        : null;
    const values: AdminOptionValue[] = [];
    if (Array.isArray(record.values)) {
      for (const valueEntry of record.values) {
        if (!valueEntry || typeof valueEntry !== "object") continue;
        const valueRecord = valueEntry as Record<string, unknown>;
        const optionId = Number(valueRecord.optionId);
        if (!Number.isInteger(optionId)) continue;
        const value =
          typeof valueRecord.value === "string" ? valueRecord.value.trim() : "";
        values.push({ optionId, value: value || String(optionId) });
      }
    }
    groups.push({ group, label, values });
  }
  return groups;
}

/** Normalise a Payload `products` document for the Prices view panel. */
export function toAdminViewProduct(raw: unknown): AdminViewProduct | null {
  if (!raw || typeof raw !== "object") return null;
  const doc = raw as Record<string, unknown>;
  const id = Number(doc.id);
  if (!Number.isInteger(id) || id < 1) return null;
  return {
    id,
    name: typeof doc.name === "string" ? doc.name : "",
    active: doc.active === true,
    markup: finiteNumberOrNull(doc.markup),
    minQuantity: finiteNumberOrNull(doc.minQuantity),
    maxQuantity: finiteNumberOrNull(doc.maxQuantity),
    optionGroups: normalizeOptionGroups(doc.optionGroups),
  };
}

/**
 * Normalise a Payload `product-prices` document into the plain shape the
 * admin Prices view uses. Returns null when the document has no usable id.
 */
export function toAdminPriceRowInput(raw: unknown): AdminPriceRowInput | null {
  if (!raw || typeof raw !== "object") return null;
  const doc = raw as Record<string, unknown>;
  const rawId = doc.id;
  const id =
    typeof rawId === "number" || typeof rawId === "string" ? rawId : null;
  if (id == null) return null;

  const optionIds = rowOptionIds(doc as StoredPriceRow);
  const key =
    typeof doc.key === "string" && doc.key.trim() !== ""
      ? doc.key.trim()
      : optionIds.join("-");
  const optionLabels = normalizeOptionLabels(doc.optionLabels);
  const displayLabel =
    typeof doc.displayLabel === "string" && doc.displayLabel.trim() !== ""
      ? doc.displayLabel.trim()
      : (formatOptionDisplayLabel(optionLabels) ?? key);

  return {
    id,
    key,
    optionIds,
    optionLabels,
    displayLabel,
    basePrice: finiteNumberOrNull(doc.basePrice),
    markupOverride: finiteNumberOrNull(doc.markupOverride),
    priceOverride: finiteNumberOrNull(doc.priceOverride),
    fetchedAt: normalizeTimestamp(doc.fetchedAt),
  };
}

/** Round a markup multiplier to 4 decimal places. */
export function roundMarkup(value: number): number {
  return Math.round(value * 10000) / 10000;
}

/** Effective markup = our retail price ÷ Sina base price (4dp). */
export function effectiveMarkupFor(
  retailPrice: number | null,
  basePrice: number | null
): number | null {
  if (retailPrice == null || basePrice == null) return null;
  if (!Number.isFinite(retailPrice) || !Number.isFinite(basePrice)) return null;
  if (basePrice <= 0 || retailPrice < 0) return null;
  return roundMarkup(retailPrice / basePrice);
}

function hasProductMarkup(productMarkup: number | null | undefined): boolean {
  return (
    productMarkup != null &&
    typeof productMarkup === "number" &&
    Number.isFinite(productMarkup)
  );
}

/** Which pricing rule applies to a row, in resolution order. */
export function priceSourceForRow(
  row: Pick<StoredPriceRow, "priceOverride" | "markupOverride">,
  productMarkup?: number | null
): AdminPriceSource {
  if (hasManualPriceOverride(row)) return "manual";
  if (rowMarkupOverride(row) != null) return "row-markup";
  if (hasProductMarkup(productMarkup)) return "product-markup";
  return "global-markup";
}

/** Human-friendly markup multiplier, e.g. `2.5×`. */
export function formatMarkupMultiplier(markup: number | null): string {
  if (markup == null || !Number.isFinite(markup)) return "—";
  return `${roundMarkup(markup)}×`;
}

/** Human-friendly CAD price, e.g. `$50.00`. */
export function formatCadPrice(price: number | null): string {
  if (price == null || !Number.isFinite(price)) return "—";
  return `$${price.toFixed(2)}`;
}

/**
 * Describe one stored row with the readable columns the Prices view shows:
 * source label, applied markup, our retail price and recalculated effective
 * markup.
 */
export function describePriceRow(
  row: AdminPriceRowInput,
  context: AdminPriceRowContext
): AdminPriceViewRow {
  const generalMarkup = resolveMarkup(
    context.productMarkup ?? null,
    context.defaultMarkup
  );
  const retailPrice = rowRetailPrice(row, generalMarkup);
  const source = priceSourceForRow(row, context.productMarkup);
  const appliedMarkup =
    source === "manual" ? null : effectiveRowMarkup(row, generalMarkup);
  return {
    ...row,
    source,
    appliedMarkup,
    retailPrice,
    effectiveMarkup: effectiveMarkupFor(retailPrice, row.basePrice),
  };
}

/** Sort readable rows by option label, then raw key. */
export function sortAdminPriceRows<T extends AdminPriceRowInput>(
  rows: T[]
): T[] {
  return [...rows].sort((a, b) => {
    const byLabel = a.displayLabel.localeCompare(b.displayLabel, undefined, {
      numeric: true,
    });
    if (byLabel !== 0) return byLabel;
    return a.key.localeCompare(b.key, undefined, { numeric: true });
  });
}

/** Describe every row for the view, sorted for display. */
export function describePriceRows(
  rows: AdminPriceRowInput[],
  context: AdminPriceRowContext
): AdminPriceViewRow[] {
  return sortAdminPriceRows(rows).map((row) => describePriceRow(row, context));
}

function positiveIntegerList(value: unknown): number[] | null {
  if (!Array.isArray(value)) return null;
  const ids: number[] = [];
  for (const entry of value) {
    const id = Number(entry);
    if (!Number.isInteger(id) || id < 1) return null;
    ids.push(id);
  }
  return canonicalOptionIds(ids);
}

/** Validate a row/bulk price-setup request payload. */
export function parsePriceSetupChange(
  input: unknown
): { ok: true; change: PriceSetupChange } | { ok: false; error: string } {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, error: "Price setup must be an object" };
  }
  const raw = input as Record<string, unknown>;
  const mode = raw.mode;
  if (mode === "default") return { ok: true, change: { mode: "default" } };
  if (mode === "markup") {
    if (raw.markup == null || raw.markup === "") {
      return { ok: false, error: "markup is required for per-row markup" };
    }
    const markup = Number(raw.markup);
    if (!Number.isFinite(markup) || markup < 1) {
      return { ok: false, error: "markup must be a number of at least 1" };
    }
    return { ok: true, change: { mode: "markup", markup } };
  }
  if (mode === "manual") {
    if (raw.price == null || raw.price === "") {
      return { ok: false, error: "price is required for a manual price" };
    }
    const price = Number(raw.price);
    if (!Number.isFinite(price) || price < 0) {
      return {
        ok: false,
        error: "price must be a number of at least 0",
      };
    }
    return { ok: true, change: { mode: "manual", price } };
  }
  return {
    ok: false,
    error: "mode must be default, markup or manual",
  };
}

/**
 * The `product-prices` field values for a price-setup choice. Modes are
 * exclusive: picking per-row markup clears an old manual price and picking a
 * manual price clears an old per-row markup; default/reset clears both.
 */
export function priceSetupData(change: PriceSetupChange): {
  markupOverride: number | null;
  priceOverride: number | null;
} {
  if (change.mode === "markup") {
    return { markupOverride: change.markup, priceOverride: null };
  }
  if (change.mode === "manual") {
    return { markupOverride: null, priceOverride: change.price };
  }
  return { markupOverride: null, priceOverride: null };
}

/** Apply a price-setup choice to a plain row input (preview/optimistic state). */
export function applyPriceSetupToRow(
  row: AdminPriceRowInput,
  change: PriceSetupChange
): AdminPriceRowInput {
  return { ...row, ...priceSetupData(change) };
}

/** Validate a bulk option-value filter (at least one option value). */
export function parseOptionValueFilter(
  input: unknown
): { ok: true; filter: OptionValueFilter } | { ok: false; error: string } {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, error: "filter must be an object of option groups" };
  }
  const filter: OptionValueFilter = {};
  let selected = 0;
  for (const [group, rawIds] of Object.entries(
    input as Record<string, unknown>
  )) {
    const ids = positiveIntegerList(rawIds);
    if (ids == null) {
      return {
        ok: false,
        error: `filter group "${group}" must be a list of option ids`,
      };
    }
    if (ids.length === 0) continue;
    filter[group] = ids;
    selected += ids.length;
  }
  if (selected === 0) {
    return { ok: false, error: "Select at least one option value" };
  }
  return { ok: true, filter };
}

/**
 * True when the row matches every constrained group in the filter (at least
 * one selected option id from each group present on the row).
 */
export function rowMatchesOptionFilter(
  row: Pick<AdminPriceRowInput, "optionIds">,
  filter: OptionValueFilter
): boolean {
  const rowIds = new Set(canonicalOptionIds(row.optionIds));
  let constrained = false;
  for (const ids of Object.values(filter)) {
    if (!ids || ids.length === 0) continue;
    constrained = true;
    if (!ids.some((id) => rowIds.has(id))) return false;
  }
  return constrained;
}

/** Rows matching an option-value filter. */
export function filterPriceRowsByOptionValues<T extends AdminPriceRowInput>(
  rows: T[],
  filter: OptionValueFilter
): T[] {
  return rows.filter((row) => rowMatchesOptionFilter(row, filter));
}

/**
 * Preview a bulk price-setup apply: which rows match the filter and how each
 * row's retail price / effective markup changes.
 */
export function previewPriceSetup(args: {
  rows: AdminPriceRowInput[];
  filter: OptionValueFilter;
  change: PriceSetupChange;
  productMarkup?: number | null;
  defaultMarkup: number;
}): PriceSetupPreview {
  const context: AdminPriceRowContext = {
    productMarkup: args.productMarkup,
    defaultMarkup: args.defaultMarkup,
  };
  const matched = filterPriceRowsByOptionValues(args.rows, args.filter);
  const previewRows = matched.map((row) => {
    const before = describePriceRow(row, context);
    const after = describePriceRow(
      applyPriceSetupToRow(row, args.change),
      context
    );
    return {
      rowId: row.id,
      label: row.displayLabel,
      beforeRetailPrice: before.retailPrice,
      afterRetailPrice: after.retailPrice,
      beforeEffectiveMarkup: before.effectiveMarkup,
      afterEffectiveMarkup: after.effectiveMarkup,
      beforeSource: before.source,
      afterSource: after.source,
    };
  });
  return {
    matchedIds: matched.map((row) => row.id),
    matchedCount: matched.length,
    rows: previewRows,
  };
}

/** Merge updated rows into local state by id (append new rows, keep order). */
export function upsertAdminPriceRows(
  rows: AdminPriceRowInput[],
  updated: AdminPriceRowInput[]
): AdminPriceRowInput[] {
  const byId = new Map<string, AdminPriceRowInput>();
  for (const row of rows) byId.set(String(row.id), row);
  for (const row of updated) byId.set(String(row.id), row);
  return sortAdminPriceRows([...byId.values()]);
}

export type QuoteRequest =
  | { ok: true; productId: number; optionIds: number[]; quantity: number }
  | { ok: false; error: string };

/**
 * Build the `POST /api/orders/quote-item` body for a "check price" selection:
 * one non-quantity option id per group (in product group order) plus the
 * chosen quantity break. Reuses the same selection validation as manual orders.
 */
export function quoteRequestForSelection(
  product: PriceableProduct & { id: number | string },
  selection: OptionSelection,
  quantity: number | null | undefined
): QuoteRequest {
  const productId = Number(product.id);
  if (!Number.isInteger(productId) || productId < 1) {
    return { ok: false, error: "Product is missing an id" };
  }
  const optionIds = selectedOptionIdsFromSelection(product, selection);
  const qty = Number(quantity);
  const complete = completeSelection(product, optionIds, qty);
  if (!complete.ok) return { ok: false, error: complete.error };
  if (!Number.isInteger(qty) || qty < 1) {
    return { ok: false, error: "Choose a quantity" };
  }
  return { ok: true, productId, optionIds, quantity: qty };
}
