/**
 * Pure helpers for manual order items in the Payload admin.
 *
 * The admin order form preloads ONE compact catalogue snapshot (categories,
 * active products with their option groups, operator-attachable print files,
 * stored `product-prices` rows and the pricing global's `defaultMarkup`) and
 * cascades entirely in the browser:
 *
 *   Category -> Product -> option groups (one select per group) -> Quantity
 *
 * Everything in this module is side-effect free (no Payload, no React, no
 * SinaLite) so the same selection validation, option-label derivation and
 * price lookup run in the admin UI and in the server-side order hook. Pricing
 * math itself lives in `storefront.ts` / `prices/storefront-prices.ts` and is
 * reused here — never duplicated.
 *
 * Stored row shape (same as storefront checkout items):
 * `{ product, quantity, options: { optionIds, labels }, unitPrice, lineTotal,
 *    designFee, priceSource: "catalog" }`
 *
 * `lineTotal` is the retail price for the combination (the stored SinaLite
 * row is priced for the chosen quantity break), `unitPrice = lineTotal /
 * quantity`, and `designFee` is the category's flat design-service fee when
 * the operator ticked "Design it for me" (otherwise 0).
 */

import { roundMoney } from "./checkout";
import { configuratorSteps } from "./configurator-steps";
import { resolveDesignFee } from "./design-service";
import {
  type StoredPriceRow,
  storedCombinationPrice,
} from "./prices/storefront-prices";
import {
  type StorefrontOptionGroup,
  priceBreakSteps,
  resolveMarkup,
  validateCombination,
} from "./storefront";

export type SnapshotOption = {
  optionId: number;
  value: string;
};

export type SnapshotOptionGroup = {
  group: string;
  label?: string | null;
  values?: SnapshotOption[] | null;
};

export type SnapshotCategory = {
  id: number;
  name: string;
  slug: string;
  designFee?: number | null;
};

export type SnapshotProduct = {
  id: number;
  name: string;
  slug: string;
  categoryId: number | null;
  optionGroups: SnapshotOptionGroup[];
  markup?: number | null;
  minQuantity?: number | null;
  maxQuantity?: number | null;
  basePrice?: number | null;
};

export type SnapshotPriceRow = {
  optionIds: number[];
  key?: string | null;
  basePrice?: number | null;
  priceOverride?: number | null;
};

export type SnapshotPrintFile = {
  id: number;
  displayName: string;
};

/** The single JSON payload returned by `GET /api/orders/order-catalogue`. */
export type CatalogueSnapshot = {
  categories: SnapshotCategory[];
  products: SnapshotProduct[];
  /** Stored price-matrix rows keyed by product id (string). */
  prices: Record<string, SnapshotPriceRow[]>;
  defaultMarkup: number;
  /** Operator-attachable artwork (id + display name only). */
  printFiles: SnapshotPrintFile[];
};

/** The minimum a product needs for selection validation + pricing. */
export type PriceableProduct = {
  id?: number | string;
  name?: string | null;
  optionGroups?: StorefrontOptionGroup[] | null;
  minQuantity?: number | null;
  maxQuantity?: number | null;
  markup?: number | null;
};

export type OptionSelection = Record<string, number>;

export type CompleteSelectionResult =
  | { ok: true; fullOptionIds: number[]; selectedOptionIds: number[] }
  | { ok: false; reason: "incomplete" | "invalid"; error: string };

export type ItemCombinationPricing =
  | {
      ok: true;
      /** Retail total for this line (print only, excludes designFee). */
      lineTotal: number;
      /** Per-unit retail price (lineTotal / quantity). */
      unitPrice: number;
      /** Flat design service fee (0 when not chosen). */
      designFee: number;
      selectedOptionIds: number[];
      fullOptionIds: number[];
      labels: string[];
    }
  | {
      ok: false;
      reason: "incomplete" | "invalid" | "no-price";
      error: string;
    };

export type CatalogItemFields = {
  product: number;
  quantity: number;
  options: { optionIds: number[]; labels: string[] };
  unitPrice: number;
  lineTotal: number;
  designFee: number;
  priceSource: "catalog";
};

const QUANTITY_GROUP = "qty";

function productLabel(product: PriceableProduct): string {
  return product.name?.trim() || "this product";
}

function optionGroupsOf(
  product: Pick<PriceableProduct, "optionGroups">
): StorefrontOptionGroup[] {
  return (product.optionGroups ?? []) as StorefrontOptionGroup[];
}

function groupLabel(group: StorefrontOptionGroup): string {
  return group.label?.trim() || group.group;
}

/**
 * The product's non-quantity option groups in the storefront configurator's
 * canonical step order (Size -> Paper & finish -> Sides -> Turnaround), so the
 * admin form asks for options in the same order customers see.
 */
export function orderedOptionGroups(
  optionGroups: StorefrontOptionGroup[] | null | undefined
): SnapshotOptionGroup[] {
  const ordered: SnapshotOptionGroup[] = [];
  for (const step of configuratorSteps(optionGroups ?? [])) {
    if (
      step.kind === "size" ||
      step.kind === "sides" ||
      step.kind === "turnaround"
    ) {
      ordered.push(step.group as SnapshotOptionGroup);
    } else if (step.kind === "finish") {
      ordered.push(...(step.groups as SnapshotOptionGroup[]));
    }
  }
  return ordered;
}

/** Active products in a category, in snapshot order (already name-sorted). */
export function productsForCategory(
  snapshot: CatalogueSnapshot,
  categoryId: number | string | null | undefined
): SnapshotProduct[] {
  if (categoryId == null || categoryId === "") return [];
  const id = Number(categoryId);
  if (!Number.isFinite(id)) return [];
  return snapshot.products.filter((product) => product.categoryId === id);
}

export function productFromSnapshot(
  snapshot: CatalogueSnapshot,
  productId: number | string | null | undefined
): SnapshotProduct | null {
  if (productId == null || productId === "") return null;
  const id = Number(productId);
  if (!Number.isFinite(id)) return null;
  return snapshot.products.find((product) => product.id === id) ?? null;
}

export function categoryFromSnapshot(
  snapshot: CatalogueSnapshot,
  categoryId: number | string | null | undefined
): SnapshotCategory | null {
  if (categoryId == null || categoryId === "") return null;
  const id = Number(categoryId);
  if (!Number.isFinite(id)) return null;
  return snapshot.categories.find((category) => category.id === id) ?? null;
}

/** Quantity price-break steps filtered by the product's min/max quantity. */
export function quantityChoices(product: PriceableProduct): number[] {
  return priceBreakSteps({
    optionGroups: optionGroupsOf(product),
    minQuantity: product.minQuantity,
    maxQuantity: product.maxQuantity,
  });
}

/** The default quantity for a freshly chosen product (first price break). */
export function defaultQuantityForProduct(
  product: PriceableProduct
): number | null {
  return quantityChoices(product)[0] ?? null;
}

/** Rebuild a per-group selection map from stored non-qty option ids. */
export function optionSelectionFromOptionIds(
  product: PriceableProduct,
  optionIds: number[] | null | undefined
): OptionSelection {
  const wanted = new Set(
    (optionIds ?? []).filter((id) => Number.isInteger(id))
  );
  const selection: OptionSelection = {};
  for (const group of orderedOptionGroups(optionGroupsOf(product))) {
    const match = (group.values ?? []).find((option) =>
      wanted.has(option.optionId)
    );
    if (match) selection[group.group] = match.optionId;
  }
  return selection;
}

/** Selected non-qty option ids in canonical group order. */
export function selectedOptionIdsFromSelection(
  product: PriceableProduct,
  selection: OptionSelection
): number[] {
  const ids: number[] = [];
  for (const group of orderedOptionGroups(optionGroupsOf(product))) {
    const id = selection[group.group];
    if (typeof id === "number" && Number.isInteger(id)) ids.push(id);
  }
  return ids;
}

/** Server-derived option labels for the chosen non-qty option ids. */
export function optionLabelsForIds(
  product: PriceableProduct,
  optionIds: number[] | null | undefined
): string[] {
  const wanted = new Set(
    (optionIds ?? []).filter((id) => Number.isInteger(id))
  );
  const labels: string[] = [];
  for (const group of orderedOptionGroups(optionGroupsOf(product))) {
    for (const option of group.values ?? []) {
      if (wanted.has(option.optionId)) {
        labels.push(option.value);
        break;
      }
    }
  }
  return labels;
}

/**
 * Validates the chosen non-qty option ids + quantity against the product and
 * returns the complete SinaLite combination (one option id per non-qty group,
 * plus the quantity-break option id).
 */
export function completeSelection(
  product: PriceableProduct,
  optionIds: number[] | null | undefined,
  quantity: number
): CompleteSelectionResult {
  const chosen = (optionIds ?? []).filter((id) => Number.isInteger(id));
  const validation = validateCombination(
    {
      optionGroups: optionGroupsOf(product),
      minQuantity: product.minQuantity,
      maxQuantity: product.maxQuantity,
    },
    chosen,
    quantity
  );
  if (!validation.ok) {
    return {
      ok: false,
      reason: "invalid",
      error: `Invalid selection for "${productLabel(product)}": ${validation.error}`,
    };
  }

  const groups = orderedOptionGroups(optionGroupsOf(product));
  const missing = groups.filter(
    (group) =>
      !(group.values ?? []).some((option) => chosen.includes(option.optionId))
  );
  if (missing.length > 0) {
    return {
      ok: false,
      reason: "incomplete",
      error: `Choose ${missing.map(groupLabel).join(", ")} for "${productLabel(product)}".`,
    };
  }

  return {
    ok: true,
    fullOptionIds: validation.optionIds,
    selectedOptionIds: selectedOptionIdsFromSelection(
      product,
      optionSelectionFromOptionIds(product, chosen)
    ),
  };
}

/**
 * Server-authoritative price for one order line:
 * - validates the combination (quantity break + one option per group),
 * - looks up the stored `product-prices` row by its option-id set,
 * - `priceOverride` wins, otherwise `basePrice × markup`,
 * - derives `lineTotal` (retail for the combination), `unitPrice`
 *   (`lineTotal / quantity`) and the flat `designFee`.
 *
 * Never called with a client-submitted price. Returns a clear, operator-facing
 * error when the combination has no stored price row.
 */
export function priceOrderItemCombination(input: {
  product: PriceableProduct;
  category?: { slug?: string | null; designFee?: number | null } | null;
  priceRows?: StoredPriceRow[] | null;
  defaultMarkup: number;
  optionIds: number[] | null | undefined;
  quantity: number;
  designService: boolean;
}): ItemCombinationPricing {
  const { product, quantity } = input;
  if (!Number.isInteger(quantity) || quantity < 1) {
    return {
      ok: false,
      reason: "invalid",
      error: `Quantity for "${productLabel(product)}" must be a positive whole number.`,
    };
  }

  const complete = completeSelection(product, input.optionIds, quantity);
  if (!complete.ok) return complete;

  const markup = resolveMarkup(product.markup, input.defaultMarkup);
  const lineTotal = storedCombinationPrice(
    input.priceRows ?? [],
    complete.fullOptionIds,
    markup
  );
  if (lineTotal == null) {
    return {
      ok: false,
      reason: "no-price",
      error: `No stored price for "${productLabel(product)}" with this combination — pick another combination or run the price refresh.`,
    };
  }

  const designFee = input.designService ? resolveDesignFee(input.category) : 0;

  return {
    ok: true,
    lineTotal: roundMoney(lineTotal),
    unitPrice: roundMoney(lineTotal / quantity),
    designFee: roundMoney(designFee),
    selectedOptionIds: complete.selectedOptionIds,
    fullOptionIds: complete.fullOptionIds,
    labels: optionLabelsForIds(product, complete.selectedOptionIds),
  };
}

/** Price a selection against the preloaded browser snapshot. */
export function priceSnapshotItem(
  snapshot: CatalogueSnapshot,
  product: SnapshotProduct,
  optionIds: number[] | null | undefined,
  quantity: number,
  designService: boolean
): ItemCombinationPricing {
  const category = categoryFromSnapshot(snapshot, product.categoryId);
  return priceOrderItemCombination({
    product,
    category,
    priceRows: snapshot.prices[String(product.id)] ?? [],
    defaultMarkup: snapshot.defaultMarkup,
    optionIds,
    quantity,
    designService,
  });
}

/** Build the stored item fields from a successful pricing result. */
export function catalogItemFields(
  productId: number,
  quantity: number,
  pricing: Extract<ItemCombinationPricing, { ok: true }>
): CatalogItemFields {
  return {
    product: productId,
    quantity,
    options: {
      optionIds: pricing.selectedOptionIds,
      labels: pricing.labels,
    },
    unitPrice: pricing.unitPrice,
    lineTotal: pricing.lineTotal,
    designFee: pricing.designFee,
    priceSource: "catalog",
  };
}

/** The design-service fee displayed for a category (0 when unknown/free). */
export function designFeeForCategory(
  category: { slug?: string | null; designFee?: number | null } | null
): number {
  if (!category) return 0;
  return resolveDesignFee(category);
}

/** True when a stored item row had the design-service add-on chosen. */
export function isDesignServiceSelected(
  item: { designFee?: number | null } | null | undefined
): boolean {
  const fee = item?.designFee;
  return typeof fee === "number" && Number.isFinite(fee) && fee > 0;
}

/** Normalize a relationship value (id or populated object) to a number id. */
export function relationshipId(value: unknown): number | string | null {
  if (typeof value === "number" || typeof value === "string") return value;
  if (value && typeof value === "object" && "id" in value) {
    const id = (value as { id?: unknown }).id;
    if (typeof id === "number" || typeof id === "string") return id;
  }
  return null;
}

/** Extract the non-qty option ids from a stored `options` JSON value. */
export function optionIdsFromStoredOptions(options: unknown): number[] {
  if (!options || typeof options !== "object" || Array.isArray(options)) {
    return [];
  }
  const raw = (options as { optionIds?: unknown }).optionIds;
  if (!Array.isArray(raw)) return [];
  return raw
    .map((value) => Number(value))
    .filter((value) => Number.isInteger(value));
}

export { QUANTITY_GROUP };
