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

import { configuratorSteps } from "./configurator-steps";
import { resolveDesignFee } from "./design-service";
import { roundMoney } from "./money";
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
  markupOverride?: number | null;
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
  /** Stored sparse `product-prices` cache rows keyed by product id (string). */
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
 * display order (one step per stored group), so the admin form asks for
 * options in the same order customers see.
 */
export function orderedOptionGroups(
  optionGroups: StorefrontOptionGroup[] | null | undefined
): SnapshotOptionGroup[] {
  const ordered: SnapshotOptionGroup[] = [];
  for (const step of configuratorSteps(optionGroups ?? [])) {
    if (step.kind === "option") {
      ordered.push(step.group as SnapshotOptionGroup);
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

export type SingletonSelectionState = {
  /** Resolved category (singleton preselected when there is only one). */
  categoryId: number | "";
  /** Resolved product (singleton preselected for the chosen category). */
  productId: number | null;
  /** Per-group option selection after singleton groups are filled in. */
  selection: OptionSelection;
  /** Selected non-qty option ids in canonical group order. */
  optionIds: number[];
  /** Resolved quantity break (singleton preselected when only one step). */
  quantity: number | null;
};

export type SingletonSelectionInput = {
  snapshot: CatalogueSnapshot;
  categoryId?: number | string | "" | null;
  productId?: number | string | null;
  selection?: OptionSelection | null;
  quantity?: number | string | null;
};

function resolveSingletonCategory(
  snapshot: CatalogueSnapshot,
  requested: number | string | "" | null | undefined
): number | "" {
  const id = Number(requested);
  if (
    Number.isInteger(id) &&
    snapshot.categories.some((category) => category.id === id)
  ) {
    return id;
  }
  return snapshot.categories.length === 1 ? snapshot.categories[0].id : "";
}

function resolveSingletonProduct(
  snapshot: CatalogueSnapshot,
  categoryId: number | "",
  requested: number | string | null | undefined
): { categoryId: number | ""; product: SnapshotProduct | null } {
  const id = Number(requested);
  if (Number.isInteger(id)) {
    const candidate = productFromSnapshot(snapshot, id);
    if (candidate) {
      const resolvedCategory =
        categoryId === "" ? (candidate.categoryId ?? "") : categoryId;
      if (
        candidate.categoryId == null ||
        candidate.categoryId === resolvedCategory
      ) {
        return { categoryId: resolvedCategory, product: candidate };
      }
    }
  }
  const categoryProducts = productsForCategory(snapshot, categoryId);
  return {
    categoryId,
    product: categoryProducts.length === 1 ? categoryProducts[0] : null,
  };
}

function resolveGroupSelection(
  product: SnapshotProduct | null,
  incoming: OptionSelection
): OptionSelection {
  if (!product) return {};
  const selection: OptionSelection = {};
  for (const group of orderedOptionGroups(product.optionGroups)) {
    const values = group.values ?? [];
    const existing = incoming[group.group];
    if (
      typeof existing === "number" &&
      values.some((option) => option.optionId === existing)
    ) {
      selection[group.group] = existing;
    } else if (values.length === 1) {
      selection[group.group] = values[0].optionId;
    }
  }
  return selection;
}

function resolveSingletonQuantity(
  product: SnapshotProduct | null,
  requested: number | string | null | undefined
): number | null {
  if (!product) return null;
  const steps = quantityChoices(product);
  const quantity = Number(requested);
  if (Number.isFinite(quantity) && steps.includes(quantity)) {
    return quantity;
  }
  return steps.length === 1 ? steps[0] : null;
}

/**
 * Preselects every single-option step of the Category -> Product -> option
 * groups -> Quantity cascade and drops dependent choices that are no longer
 * valid when a parent changes.
 *
 * Rules (all pure, no React/Payload):
 *  - category: keep the requested category when it exists in the snapshot;
 *    otherwise auto-select the only category when there is exactly one.
 *  - product: keep the requested product when it belongs to the resolved
 *    category; otherwise auto-select the category's only product.
 *  - option groups: keep an existing pick when it is still a member of that
 *    group's values; otherwise select the group's value when it has exactly
 *    one (multi-value groups without a valid pick stay unselected).
 *  - quantity: keep the requested quantity when it is a valid price-break step
 *    for the product; otherwise select the only step when there is exactly one.
 *
 * Callers pass an empty `selection` / `productId` after a parent change to
 * reset dependents before this re-evaluates the singletons; existing saved
 * rows are never run through this on load.
 */
export function applySingletonSelections(
  input: SingletonSelectionInput
): SingletonSelectionState {
  const resolvedCategory = resolveSingletonCategory(
    input.snapshot,
    input.categoryId
  );
  const { categoryId, product } = resolveSingletonProduct(
    input.snapshot,
    resolvedCategory,
    input.productId
  );
  const selection = resolveGroupSelection(product, input.selection ?? {});
  return {
    categoryId,
    productId: product?.id ?? null,
    selection,
    optionIds: product
      ? selectedOptionIdsFromSelection(product, selection)
      : [],
    quantity: resolveSingletonQuantity(product, input.quantity),
  };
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
 * - `priceOverride` wins, otherwise `basePrice × markup` (with the row's
 *   `markupOverride` ahead of the product markup),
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
      error: `No stored price for "${productLabel(product)}" with this combination — pick another combination or click Quote price.`,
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
