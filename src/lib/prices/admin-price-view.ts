/**
 * Pure helpers behind the per-product admin **Prices** view
 * (`src/components/admin/ProductPricesView.tsx`).
 *
 * The view is a readable price sheet for one product: stored
 * `product-prices` rows are grouped by their non-quantity option combination
 * (the collapsible group header lists every option in that combination) and
 * each group lists one row per quantity tier from the product. Tiers that have
 * never been quoted are shown as unquoted rows (`—`) with a **Sync & populate**
 * action when their non-quantity combination is still a valid selection for the
 * product's current options; otherwise the action is disabled with the reason.
 *
 * These helpers keep the resolution order and markup math identical to the
 * storefront/checkout authority (`src/lib/prices/storefront-prices.ts`):
 *   1. `priceOverride` — operator-set final retail price, wins as-is;
 *   2. `markupOverride` — per-row markup;
 *   3. product `markup`;
 *   4. `pricing.defaultMarkup` global fallback.
 * The effective markup shown next to a row is always recalculated from the
 * resulting price: `ourPrice / sinaBasePrice`.
 *
 * Row price setup is an exclusive choice:
 *   - `default`: clear both overrides → follow the product's general markup;
 *   - `markup`: set `markupOverride` and clear `priceOverride`;
 *   - `manual`: set `priceOverride` and clear `markupOverride`.
 */

import { quantityChoices } from "../order-items";
import { quantityOptionId, resolveMarkup } from "../storefront";
import { markupFromPrice, roundMarkup } from "./markup";
import {
  type ResolvedOptionLabel,
  type StoredPriceRow,
  effectiveRowMarkup,
  formatOptionDisplayLabel,
  hasManualPriceOverride,
  optionIdsKey,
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

/** Exclusive price-setup choice for a row. */
export type PriceSetupChange =
  | { mode: "default" }
  | { mode: "markup"; markup: number }
  | { mode: "manual"; price: number };

/** One quantity tier row inside a collapsible option group. */
export type AdminPriceGroupRow = {
  /** Stable key for React/test ids (`stored:<id>` or `unquoted:<full key>`). */
  id: string;
  /** Existing `product-prices` row id, or null when this tier is unquoted. */
  rowId: number | string | null;
  stored: boolean;
  /** Numeric quantity break when known (for sorting and quoting). */
  quantity: number | null;
  quantityLabel: string;
  quantityOptionId: number | null;
  /** Non-quantity option ids in product group order (for quote-item). */
  quoteOptionIds: number[];
  /** True when quoteOptionIds form a complete selection for current options. */
  quotable: boolean;
  /** Operator-facing reason the combination cannot be quoted. */
  quoteUnavailableReason: string | null;
  /** Full option ids including the quantity tier option id. */
  optionIds: number[];
  key: string;
  displayLabel: string;
  basePrice: number | null;
  markupOverride: number | null;
  priceOverride: number | null;
  fetchedAt: string | null;
  source: AdminPriceSource;
  appliedMarkup: number | null;
  retailPrice: number | null;
  effectiveMarkup: number | null;
};

/** A collapsible group: one option combination + one row per quantity tier. */
export type AdminPriceGroup = {
  /** Canonical key of the non-quantity option ids (group identity). */
  key: string;
  /** Non-quantity option ids in product group order. */
  optionIds: number[];
  /** Human description of every option in the group. */
  label: string;
  rows: AdminPriceGroupRow[];
  counts: {
    quantities: number;
    rowMarkup: number;
    manual: number;
    notQuoted: number;
  };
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
  const effectiveMarkup =
    retailPrice != null && row.basePrice != null
      ? markupFromPrice(row.basePrice, retailPrice)
      : null;
  return {
    ...row,
    source,
    appliedMarkup,
    retailPrice,
    effectiveMarkup,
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

/** Validate a row price-setup request payload. */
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

function isQtyGroup(group: AdminOptionGroup): boolean {
  return group.group === "qty";
}

function productQtyOptionIds(product: AdminViewProduct): Set<number> {
  return new Set(
    product.optionGroups
      .filter(isQtyGroup)
      .flatMap((group) => group.values.map((value) => value.optionId))
  );
}

function rowQtyOptionIds(
  row: Pick<AdminPriceRowInput, "optionIds" | "optionLabels">,
  currentQtyOptionIds: Set<number>
): Set<number> {
  const storedQtyIds = new Set(
    row.optionLabels
      .filter((label) => label.group === "qty")
      .map((label) => label.optionId)
  );
  return new Set(
    row.optionIds.filter(
      (id) => currentQtyOptionIds.has(id) || storedQtyIds.has(id)
    )
  );
}

/** Order option ids by the product's group/value order, extra ids last. */
function orderedOptionIds(ids: number[], groups: AdminOptionGroup[]): number[] {
  const wanted = new Set(ids);
  const ordered: number[] = [];
  const seen = new Set<number>();
  for (const group of groups) {
    for (const value of group.values) {
      if (wanted.has(value.optionId) && !seen.has(value.optionId)) {
        ordered.push(value.optionId);
        seen.add(value.optionId);
      }
    }
  }
  for (const id of [...wanted].sort((a, b) => a - b)) {
    if (!seen.has(id)) ordered.push(id);
  }
  return ordered;
}

/** Human description of every non-quantity option in a group. */
function groupLabelFor(
  product: AdminViewProduct,
  nonQtyIds: number[],
  fallbackRow: AdminPriceRowInput | undefined
): string {
  const wanted = new Set(nonQtyIds);
  const currentQtyIds = productQtyOptionIds(product);
  const qtyIds = fallbackRow
    ? rowQtyOptionIds(fallbackRow, currentQtyIds)
    : currentQtyIds;
  const labels: string[] = [];
  const labelled = new Set<number>();
  const addLabel = (optionId: number, text: string) => {
    if (!wanted.has(optionId) || labelled.has(optionId)) return;
    labelled.add(optionId);
    labels.push(text);
  };
  for (const group of product.optionGroups) {
    if (isQtyGroup(group)) continue;
    for (const value of group.values) {
      addLabel(value.optionId, `${group.label ?? group.group}: ${value.value}`);
    }
  }
  for (const label of fallbackRow?.optionLabels ?? []) {
    if (label.group === "qty" || qtyIds.has(label.optionId)) continue;
    addLabel(label.optionId, `${label.label}: ${label.value}`);
  }
  if (labels.length > 0) return labels.join(" · ");

  const storedLabels = (fallbackRow?.optionLabels ?? []).filter(
    (label) => label.group !== "qty" && !qtyIds.has(label.optionId)
  );
  const fallbackText = storedLabels
    .map((label) => `${label.label}: ${label.value}`)
    .join(" · ");
  if (fallbackText !== "") return fallbackText;
  return (
    fallbackRow?.displayLabel || fallbackRow?.key || optionIdsKey(nonQtyIds)
  );
}

function storedQtyLabel(
  row: AdminPriceRowInput,
  qtyOptionIds: Set<number>
): string | null {
  const matched = row.optionLabels.find(
    (label) => label.group === "qty" || qtyOptionIds.has(label.optionId)
  );
  if (matched) return matched.value;
  return null;
}

function quoteAvailabilityFor(
  product: AdminViewProduct,
  nonQtyIds: number[]
): { quotable: boolean; reason: string | null } {
  const nonQtyGroups = product.optionGroups.filter(
    (group) => !isQtyGroup(group)
  );
  const idToGroup = new Map<number, AdminOptionGroup>();
  for (const group of nonQtyGroups) {
    for (const value of group.values) idToGroup.set(value.optionId, group);
  }
  const selectedGroups = new Map<string, AdminOptionGroup>();
  for (const id of nonQtyIds) {
    const group = idToGroup.get(id);
    if (!group) {
      return {
        quotable: false,
        reason:
          "This combination uses option values that are no longer available.",
      };
    }
    if (selectedGroups.has(group.group)) {
      return {
        quotable: false,
        reason: "This combination selects more than one value for an option.",
      };
    }
    selectedGroups.set(group.group, group);
  }
  const missing = nonQtyGroups.filter(
    (group) => !selectedGroups.has(group.group)
  );
  if (missing.length > 0) {
    return {
      quotable: false,
      reason: `Choose ${missing
        .map((group) => group.label ?? group.group)
        .join(", ")} to quote this combination.`,
    };
  }
  return { quotable: true, reason: null };
}

function makeGroupRow(args: {
  nonQtyIds: number[];
  product: AdminViewProduct;
  quantity: number | null;
  quantityLabel: string;
  quantityOptionId: number | null;
  storedRow: AdminPriceRowInput | null;
  context: AdminPriceRowContext;
}): AdminPriceGroupRow {
  const {
    nonQtyIds,
    product,
    quantity,
    quantityLabel,
    quantityOptionId,
    storedRow,
    context,
  } = args;
  const fullOptionIds =
    quantityOptionId != null
      ? [...nonQtyIds, quantityOptionId]
      : [...nonQtyIds];
  const fullKey = optionIdsKey(fullOptionIds);
  const quoteAvailability = quoteAvailabilityFor(product, nonQtyIds);
  const baseInput: AdminPriceRowInput = storedRow ?? {
    id: `unquoted:${fullKey}`,
    key: fullKey,
    optionIds: fullOptionIds,
    optionLabels: [],
    displayLabel: `${groupLabelFor(product, nonQtyIds, undefined)} · ${quantityLabel}`,
    basePrice: null,
    markupOverride: null,
    priceOverride: null,
    fetchedAt: null,
  };
  const described = describePriceRow(baseInput, context);
  return {
    id: storedRow ? `stored:${storedRow.id}` : `unquoted:${fullKey}`,
    rowId: storedRow?.id ?? null,
    stored: storedRow != null,
    quantity,
    quantityLabel,
    quantityOptionId,
    quoteOptionIds: nonQtyIds,
    quotable: quoteAvailability.quotable,
    quoteUnavailableReason: quoteAvailability.reason,
    optionIds: storedRow ? storedRow.optionIds : fullOptionIds,
    key: storedRow?.key ?? fullKey,
    displayLabel: baseInput.displayLabel,
    basePrice: described.basePrice,
    markupOverride: described.markupOverride,
    priceOverride: described.priceOverride,
    fetchedAt: described.fetchedAt,
    source: described.source,
    appliedMarkup: described.appliedMarkup,
    retailPrice: described.retailPrice,
    effectiveMarkup: described.effectiveMarkup,
  };
}

/**
 * Build the collapsible option groups for one product's Prices view:
 *
 * - One group per stored non-quantity option combination (canonical option-id
 *   set), labelled with every option in that combination.
 * - Inside each group, one row per quantity tier from the product's quantity
 *   price breaks. A tier with no stored `product-prices` row is still shown as
 *   an unquoted row (`stored: false`, prices `null`) so Sync & populate can
 *   create it on demand when `quotable`; otherwise the row shows why it cannot
 *   be quoted for the current options.
 * - Stored rows whose quantity is not in the current price-break list are
 *   appended rather than hidden.
 */
export function buildPriceGroups(args: {
  product: AdminViewProduct;
  rows: AdminPriceRowInput[];
  productMarkup?: number | null;
  defaultMarkup: number;
}): AdminPriceGroup[] {
  const { product, rows, defaultMarkup } = args;
  const context: AdminPriceRowContext = {
    productMarkup: args.productMarkup ?? product.markup,
    defaultMarkup,
  };
  const qtyGroup = product.optionGroups.find(isQtyGroup) ?? null;
  const qtyValues = qtyGroup?.values ?? [];
  const qtyOptionIds = productQtyOptionIds(product);
  const qtyValueById = new Map(
    qtyValues.map((value) => [value.optionId, value.value])
  );
  const nonQtyGroups = product.optionGroups.filter(
    (group) => !isQtyGroup(group)
  );

  const rowsByGroup = new Map<string, AdminPriceRowInput[]>();
  const rowsByFullKey = new Map<string, AdminPriceRowInput>();
  for (const row of rows) {
    rowsByFullKey.set(optionIdsKey(row.optionIds), row);
    const rowQtyIds = rowQtyOptionIds(row, qtyOptionIds);
    const nonQtyIds = orderedOptionIds(
      row.optionIds.filter((id) => !rowQtyIds.has(id)),
      nonQtyGroups
    );
    const groupKey = optionIdsKey(nonQtyIds);
    const existing = rowsByGroup.get(groupKey);
    if (existing) existing.push(row);
    else rowsByGroup.set(groupKey, [row]);
  }

  const quantitySteps = quantityChoices(product);
  const groups: AdminPriceGroup[] = [];

  for (const [groupKey, groupStoredRows] of rowsByGroup) {
    const firstRow = groupStoredRows[0];
    const firstRowQtyIds = rowQtyOptionIds(firstRow, qtyOptionIds);
    const nonQtyIds = orderedOptionIds(
      firstRow.optionIds.filter((id) => !firstRowQtyIds.has(id)),
      nonQtyGroups
    );
    const label = groupLabelFor(product, nonQtyIds, firstRow);
    const groupRows: AdminPriceGroupRow[] = [];
    const matchedStoredIds = new Set<string>();

    for (const quantity of quantitySteps) {
      const qtyOptionId = quantityOptionId(product, quantity);
      if (qtyOptionId == null) continue;
      const fullKey = optionIdsKey([...nonQtyIds, qtyOptionId]);
      const storedRow = rowsByFullKey.get(fullKey) ?? null;
      if (storedRow) matchedStoredIds.add(String(storedRow.id));
      const qtyLabel = qtyValueById.get(qtyOptionId) ?? String(quantity);
      groupRows.push(
        makeGroupRow({
          nonQtyIds,
          product,
          quantity,
          quantityLabel: qtyLabel,
          quantityOptionId: qtyOptionId,
          storedRow,
          context,
        })
      );
    }

    // Keep stored rows whose quantity tier is outside the product's current
    // price-break list visible instead of silently dropping them.
    for (const storedRow of groupStoredRows) {
      if (matchedStoredIds.has(String(storedRow.id))) continue;
      const storedRowQtyIds = rowQtyOptionIds(storedRow, qtyOptionIds);
      const qtyOptId =
        storedRow.optionIds.find((id) => storedRowQtyIds.has(id)) ?? null;
      const qtyLabel =
        storedQtyLabel(storedRow, storedRowQtyIds) ??
        (qtyOptId != null ? qtyValueById.get(qtyOptId) : null) ??
        storedRow.displayLabel ??
        storedRow.key;
      const parsedQty = Number(qtyLabel);
      groupRows.push(
        makeGroupRow({
          nonQtyIds,
          product,
          quantity:
            Number.isFinite(parsedQty) && parsedQty > 0 ? parsedQty : null,
          quantityLabel: qtyLabel,
          quantityOptionId: qtyOptId,
          storedRow,
          context,
        })
      );
    }

    groupRows.sort((a, b) => {
      const aQty = a.quantity ?? Number.POSITIVE_INFINITY;
      const bQty = b.quantity ?? Number.POSITIVE_INFINITY;
      if (aQty !== bQty) return aQty - bQty;
      return a.quantityLabel.localeCompare(b.quantityLabel, undefined, {
        numeric: true,
      });
    });

    groups.push({
      key: groupKey,
      optionIds: nonQtyIds,
      label,
      rows: groupRows,
      counts: {
        quantities: groupRows.length,
        rowMarkup: groupRows.filter(
          (row) => row.stored && row.source === "row-markup"
        ).length,
        manual: groupRows.filter((row) => row.stored && row.source === "manual")
          .length,
        notQuoted: groupRows.filter((row) => !row.stored).length,
      },
    });
  }

  return groups.sort((a, b) => {
    const byLabel = a.label.localeCompare(b.label, undefined, {
      numeric: true,
    });
    if (byLabel !== 0) return byLabel;
    return a.key.localeCompare(b.key, undefined, { numeric: true });
  });
}
