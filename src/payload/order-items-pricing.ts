import { computeTotalsWithDiscount } from "@/lib/checkout";
import { resolveDesignFee } from "@/lib/design-service";
import { roundMoney } from "@/lib/money";
import {
  type CatalogItemFields,
  catalogItemFields,
  completeSelection,
  isDesignServiceSelected,
  optionIdsFromStoredOptions,
  optionLabelsForIds,
  relationshipId,
} from "@/lib/order-items";
import {
  type StoredPriceRow,
  storedCombinationPrice,
} from "@/lib/prices/storefront-prices";
import {
  DEFAULT_MARKUP,
  type StorefrontOptionGroup,
  resolveMarkup,
} from "@/lib/storefront";
import type { CollectionBeforeChangeHook, Payload } from "payload";
import { ValidationError } from "payload";

/**
 * Server authority for manual order items + read-only system fields.
 *
 * `recalculateOrderItems` runs on create/update (beforeChange):
 * - For every catalog item (`priceSource !== "manual"`) whose selection changed
 *   (or every item on create) it validates the product is active and the chosen
 *   option ids form a complete combination (one option per non-qty group plus
 *   the quantity price break), then recalculates the retail price from the
 *   sparse `product-prices` cache using the shared write-through quote service
 *   (`src/lib/prices/quote.ts`): a not-yet-cached combination is quoted from
 *   SinaLite once, stored, and priced. The client's `unitPrice` / `lineTotal` /
 *   `designFee` are never trusted.
 * - A combination SinaLite cannot price is rejected with a clear ValidationError
 *   telling the operator to contact us for a quote.
 * - Manual-price items (`priceSource: "manual"`) are preserved untouched.
 * - `totals.subtotal` / `discount` / `tax` / `total` are recomputed with the
 *   `computeTotalsWithDiscount` math; `totals.shipping` stays the operator's
 *   value (0 when blank). An order-level discount (`discountType` / `discountValue`)
 *   reduces the subtotal before HST, is capped at the subtotal, and is persisted
 *   as `totals.discount` (0 when none).
 * - Storefront checkout creates (no operator user on the local-API request)
 *   are skipped — checkout already re-priced and validated those lines, and
 *   its live-quote fallback must stay unchanged.
 *
 * `preserveReadOnlyOrderFields` keeps system-populated fields intact on update:
 * the admin renders them read-only (so they may be omitted from submitted
 * data), and this hook restores the existing value from `originalDoc` whenever
 * one is missing/null.
 */

type OrderItemLike = {
  id?: string | null;
  product?: unknown;
  quantity?: number | null;
  options?: unknown;
  unitPrice?: number | null;
  lineTotal?: number | null;
  designFee?: number | null;
  priceSource?: string | null;
  printFile?: unknown;
  sinaLiteOrderId?: string | null;
  sinaLiteStatus?: string | null;
  [key: string]: unknown;
};

type OrderLike = {
  id: number | string;
  channel?: string | null;
  createdBy?: unknown;
  invoiceStatus?: string | null;
  statusBeforeHold?: string | null;
  paymentReference?: string | null;
  paymentGross?: number | null;
  paymentFee?: number | null;
  paidAt?: string | null;
  waveInvoiceId?: string | null;
  waveInvoiceNumber?: string | null;
  waveInvoiceUrl?: string | null;
  wavePdfUrl?: string | null;
  waveInvoicedAt?: string | null;
  wavePaymentId?: string | null;
  wavePaymentRecordedAt?: string | null;
  waveStatusSyncedAt?: string | null;
  discountType?: string | null;
  discountValue?: number | null;
  discountReason?: string | null;
  items?: OrderItemLike[];
  totals?: {
    subtotal?: number | null;
    discount?: number | null;
    tax?: number | null;
    shipping?: number | null;
    total?: number | null;
  } | null;
  [key: string]: unknown;
};

type RawProduct = {
  id: number | string;
  name?: string | null;
  active?: boolean | null;
  category?: unknown;
  sinaLiteProductId?: string | null;
  optionGroups?: StorefrontOptionGroup[] | null;
  minQuantity?: number | null;
  maxQuantity?: number | null;
  markup?: number | null;
};

type RawCategory = {
  id: number | string;
  slug?: string | null;
  designFee?: number | null;
};

type RawPriceRow = StoredPriceRow & {
  product?: unknown;
};

/** Top-level system-populated fields that must survive an admin update. */
export const READ_ONLY_ORDER_FIELDS = [
  "invoiceStatus",
  "statusBeforeHold",
  "createdBy",
  "paymentReference",
  "paymentGross",
  "paymentFee",
  "paidAt",
  "waveInvoiceId",
  "waveInvoiceNumber",
  "waveInvoiceUrl",
  "wavePdfUrl",
  "waveInvoicedAt",
  "wavePaymentId",
  "wavePaymentAttemptedAmount",
  "wavePaymentRecordedAt",
  "waveStatusSyncedAt",
] as const;

/** Nested `totals` fields that are derived (shipping stays operator-editable). */
export const READ_ONLY_TOTAL_FIELDS = [
  "subtotal",
  "discount",
  "tax",
  "total",
] as const;

function copyNested(
  target: Record<string, unknown>,
  source: Record<string, unknown>,
  parent: string,
  key: string
): void {
  const sourceParent = source[parent];
  if (!sourceParent || typeof sourceParent !== "object") return;
  const originalValue = (sourceParent as Record<string, unknown>)[key];
  if (originalValue == null) return;

  const targetParent =
    target[parent] && typeof target[parent] === "object"
      ? (target[parent] as Record<string, unknown>)
      : {};
  const incoming = targetParent[key];
  if (incoming === undefined || incoming === null) {
    targetParent[key] = originalValue;
    target[parent] = targetParent;
  }
}

export const preserveReadOnlyOrderFields: CollectionBeforeChangeHook<
  OrderLike
> = ({ data, originalDoc, operation }) => {
  if (operation !== "update" || !data || !originalDoc) return data;

  const target = data as Record<string, unknown>;
  const source = originalDoc as Record<string, unknown>;

  for (const field of READ_ONLY_ORDER_FIELDS) {
    const originalValue = source[field];
    if (originalValue == null) continue;
    const incoming = target[field];
    if (incoming === undefined || incoming === null) {
      target[field] = originalValue;
    }
  }

  for (const field of READ_ONLY_TOTAL_FIELDS) {
    copyNested(target, source, "totals", field);
  }

  return data;
};

function itemSignature(item: OrderItemLike): string {
  return [
    String(relationshipId(item.product) ?? ""),
    String(Number(item.quantity) || 0),
    optionIdsFromStoredOptions(item.options)
      .sort((a, b) => a - b)
      .join("-"),
    item.priceSource ?? "catalog",
    isDesignServiceSelected(item) ? "1" : "0",
  ].join("|");
}

function originalItemFor(
  item: OrderItemLike,
  index: number,
  originalItems: OrderItemLike[]
): OrderItemLike | null {
  if (item.id != null) {
    const match = originalItems.find(
      (candidate) =>
        candidate.id != null && String(candidate.id) === String(item.id)
    );
    if (match) return match;
  }
  return originalItems[index] ?? null;
}

function numericProductId(item: OrderItemLike): number | null {
  const id = relationshipId(item.product);
  if (id == null) return null;
  const numeric = Number(id);
  return Number.isFinite(numeric) ? numeric : null;
}

function validationError(
  message: string,
  path: string,
  req: Parameters<CollectionBeforeChangeHook>[0]["req"]
): ValidationError {
  return new ValidationError({
    collection: "orders",
    errors: [{ message, path }],
    req,
  });
}

function finiteOrZero(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function normalizeDiscountType(value: unknown): "none" | "amount" | "percent" {
  return value === "amount" || value === "percent" ? value : "none";
}

/**
 * Compute the order-level discount amount from the operator's inputs.
 * - `none` → 0
 * - `amount` → min(value, subtotal), never negative
 * - `percent` → round(subtotal * value / 100), clamped to 0–100 and subtotal
 * Non-finite values resolve to 0; everything is rounded with `roundMoney`.
 */
export function computeDiscountAmount(args: {
  discountType: unknown;
  discountValue: unknown;
  subtotal: number;
}): number {
  const type = normalizeDiscountType(args.discountType);
  const safeSubtotal = roundMoney(args.subtotal);
  const rawValue =
    typeof args.discountValue === "number" &&
    Number.isFinite(args.discountValue)
      ? args.discountValue
      : 0;

  if (type === "none") return 0;
  if (type === "amount") {
    return roundMoney(Math.min(Math.max(rawValue, 0), safeSubtotal));
  }
  const percent = Math.max(0, Math.min(rawValue, 100));
  return roundMoney(Math.min((safeSubtotal * percent) / 100, safeSubtotal));
}

/**
 * Field validator for `discountValue`: rejects missing, non-finite, negative
 * and out-of-range percent values. `discountType` is read from the sibling
 * field so `none` ignores a stray value.
 */
export function validateDiscountValue(
  value: unknown,
  options?: {
    siblingData?: { discountType?: unknown };
    siblingDoc?: { discountType?: unknown };
  }
): true | string {
  const type = normalizeDiscountType(
    options?.siblingData?.discountType ?? options?.siblingDoc?.discountType
  );
  if (type === "none") return true;
  if (value == null || value === "") return "Enter a discount amount.";
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return "Discount must be a number.";
  }
  if (value < 0) return "Discount cannot be negative.";
  if (type === "percent" && value > 100) {
    return "Percent discount cannot exceed 100%.";
  }
  return true;
}

type TotalsSource = { totals?: OrderLike["totals"] };

type ShippingInput = { present: false } | { present: true; value: number };

function incomingShipping(data: TotalsSource): ShippingInput {
  const value = data.totals?.shipping;
  if (value === undefined) return { present: false };
  if (value === null) return { present: true, value: 0 };
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return { present: true, value };
  }
  return { present: true, value: 0 };
}

function effectiveShipping(
  data: TotalsSource,
  originalDoc: TotalsSource | undefined
): number {
  const incoming = incomingShipping(data);
  if (incoming.present) return incoming.value;
  const original = originalDoc?.totals?.shipping;
  return typeof original === "number" &&
    Number.isFinite(original) &&
    original >= 0
    ? original
    : 0;
}

function shippingChanged(
  data: TotalsSource,
  originalDoc: TotalsSource | undefined
): boolean {
  const incoming = incomingShipping(data);
  if (!incoming.present) return false;
  return (
    incoming.value !== effectiveShipping({ totals: undefined }, originalDoc)
  );
}

type DiscountInput = {
  present: boolean;
  type: "none" | "amount" | "percent";
  value: number;
};

function numberOrZero(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/**
 * Resolve the incoming discount input. A partial update that supplies only one
 * of `discountType` / `discountValue` inherits the other from `originalDoc`, so
 * the stored discount is never silently reset.
 */
function incomingDiscount(
  data: Partial<OrderLike>,
  originalDoc: Partial<OrderLike> | undefined
): DiscountInput {
  const hasType = data.discountType !== undefined;
  const hasValue = data.discountValue !== undefined;
  if (!(hasType || hasValue)) {
    return { present: false, type: "none", value: 0 };
  }
  return {
    present: true,
    type: hasType
      ? normalizeDiscountType(data.discountType)
      : normalizeDiscountType(originalDoc?.discountType),
    value: hasValue
      ? numberOrZero(data.discountValue)
      : numberOrZero(originalDoc?.discountValue),
  };
}

function effectiveDiscount(
  data: Partial<OrderLike>,
  originalDoc: Partial<OrderLike> | undefined
): { type: "none" | "amount" | "percent"; value: number } {
  const incoming = incomingDiscount(data, originalDoc);
  if (incoming.present) return { type: incoming.type, value: incoming.value };
  return {
    type: normalizeDiscountType(originalDoc?.discountType),
    value: numberOrZero(originalDoc?.discountValue),
  };
}

function discountChanged(
  data: Partial<OrderLike>,
  originalDoc: Partial<OrderLike> | undefined
): boolean {
  const incoming = incomingDiscount(data, originalDoc);
  if (!incoming.present) return false;
  return (
    incoming.type !== normalizeDiscountType(originalDoc?.discountType) ||
    incoming.value !== numberOrZero(originalDoc?.discountValue)
  );
}

function itemIdList(items: OrderItemLike[]): string[] {
  return items.filter((item) => item.id != null).map((item) => String(item.id));
}

function itemsArrayChanged(
  items: OrderItemLike[],
  originalItems: OrderItemLike[]
): boolean {
  if (items.length !== originalItems.length) return true;
  const currentIds = new Set(itemIdList(items));
  const originalIds = new Set(itemIdList(originalItems));
  if (currentIds.size !== originalIds.size) return true;
  for (const id of currentIds) {
    if (!originalIds.has(id)) return true;
  }
  return false;
}

function computeOrderTotals(
  items: OrderItemLike[],
  data: Partial<OrderLike>,
  originalDoc: Partial<OrderLike> | undefined
): NonNullable<OrderLike["totals"]> {
  const subtotal = roundMoney(
    items.reduce(
      (sum, item) =>
        sum + finiteOrZero(item.lineTotal) + finiteOrZero(item.designFee),
      0
    )
  );
  const discount = effectiveDiscount(data, originalDoc);
  const discountAmount = computeDiscountAmount({
    discountType: discount.type,
    discountValue: discount.value,
    subtotal,
  });
  return computeTotalsWithDiscount(
    subtotal,
    effectiveShipping(data, originalDoc),
    discountAmount
  );
}

type PricingContext = {
  products: Map<number, RawProduct>;
  categories: Map<number, RawCategory>;
  priceRows: Map<number, StoredPriceRow[]>;
  defaultMarkup: number;
  priceRefreshDays: unknown;
};

type CatalogSelection = {
  original: OrderItemLike | null;
  productId: number | null;
  optionIds: number[];
  quantity: number;
  designService: boolean;
};

const EMPTY_RESULT = Promise.resolve({ docs: [] as unknown[] });

function indexProducts(docs: RawProduct[]): {
  products: Map<number, RawProduct>;
  categoryIds: number[];
} {
  const products = new Map<number, RawProduct>();
  const categoryIds = new Set<number>();
  for (const doc of docs) {
    const id = Number(doc.id);
    if (!Number.isFinite(id)) continue;
    products.set(id, doc);
    const categoryRef = relationshipId(doc.category);
    const categoryId = categoryRef == null ? Number.NaN : Number(categoryRef);
    if (Number.isFinite(categoryId)) categoryIds.add(categoryId);
  }
  return { products, categoryIds: [...categoryIds] };
}

function indexById<T extends { id: number | string }>(
  docs: T[]
): Map<number, T> {
  const map = new Map<number, T>();
  for (const doc of docs) {
    const id = Number(doc.id);
    if (Number.isFinite(id)) map.set(id, doc);
  }
  return map;
}

function indexPriceRows(docs: RawPriceRow[]): Map<number, StoredPriceRow[]> {
  const priceRows = new Map<number, StoredPriceRow[]>();
  for (const doc of docs) {
    const productRef = relationshipId(doc.product);
    const productId = productRef == null ? Number.NaN : Number(productRef);
    if (!Number.isFinite(productId)) continue;
    const rows = priceRows.get(productId) ?? [];
    rows.push(doc);
    priceRows.set(productId, rows);
  }
  return priceRows;
}

function resolveDefaultMarkup(pricing: unknown): number {
  if (!pricing || typeof pricing !== "object") return DEFAULT_MARKUP;
  const value = (pricing as { defaultMarkup?: unknown }).defaultMarkup;
  return typeof value === "number" ? value : DEFAULT_MARKUP;
}

function resolvePriceRefreshDaysValue(pricing: unknown): unknown {
  if (!pricing || typeof pricing !== "object") return undefined;
  return (pricing as { priceRefreshDays?: unknown }).priceRefreshDays;
}

async function loadPricingContext(
  payload: Payload,
  productIds: number[],
  req: Parameters<CollectionBeforeChangeHook>[0]["req"]
): Promise<PricingContext> {
  const productQuery = { id: { in: productIds } };
  const [productsResult, pricesResult, pricing] = await Promise.all([
    productIds.length > 0
      ? payload.find({
          collection: "products",
          where: productQuery,
          depth: 0,
          pagination: false,
          overrideAccess: true,
          req,
        })
      : EMPTY_RESULT,
    productIds.length > 0
      ? payload.find({
          collection: "product-prices",
          where: { product: { in: productIds } },
          depth: 0,
          pagination: false,
          overrideAccess: true,
          req,
        })
      : EMPTY_RESULT,
    Promise.resolve(
      payload
        .findGlobal({ slug: "pricing", depth: 0, overrideAccess: true, req })
        .catch(() => null)
    ),
  ]);

  const { products, categoryIds } = indexProducts(
    productsResult.docs as unknown as RawProduct[]
  );
  const categoriesResult =
    categoryIds.length > 0
      ? await payload.find({
          collection: "product-categories",
          where: { id: { in: categoryIds } },
          depth: 0,
          pagination: false,
          overrideAccess: true,
          req,
        })
      : { docs: [] };

  return {
    products,
    categories: indexById(categoriesResult.docs as unknown as RawCategory[]),
    priceRows: indexPriceRows(pricesResult.docs as unknown as RawPriceRow[]),
    defaultMarkup: resolveDefaultMarkup(pricing),
    priceRefreshDays: resolvePriceRefreshDaysValue(pricing),
  };
}

function hasDesignServiceFlag(options: unknown): boolean {
  if (!options || typeof options !== "object" || Array.isArray(options)) {
    return false;
  }
  return (options as { designService?: unknown }).designService === true;
}

function selectionFromItem(
  item: OrderItemLike,
  original: OrderItemLike | null
): CatalogSelection {
  return {
    original,
    productId: numericProductId(item),
    optionIds: optionIdsFromStoredOptions(item.options),
    quantity: Number(item.quantity),
    designService:
      isDesignServiceSelected(item) || hasDesignServiceFlag(item.options),
  };
}

function collectSelections(
  items: OrderItemLike[],
  originalItems: OrderItemLike[],
  operation: "create" | "update"
): { selections: Map<number, CatalogSelection>; productIds: number[] } {
  const selections = new Map<number, CatalogSelection>();
  const productIds = new Set<number>();

  items.forEach((item, index) => {
    if (item.priceSource === "manual") return;
    const original = originalItemFor(item, index, originalItems);
    const unchanged =
      operation !== "create" &&
      original != null &&
      itemSignature(item) === itemSignature(original);
    if (unchanged) return;

    const selection = selectionFromItem(item, original);
    selections.set(index, selection);
    if (selection.productId != null) productIds.add(selection.productId);
  });

  return { selections, productIds: [...productIds] };
}

function requireActiveProduct(
  index: number,
  selection: CatalogSelection,
  context: PricingContext,
  req: Parameters<CollectionBeforeChangeHook>[0]["req"]
): { product: RawProduct; productId: number } {
  const path = `items.${index}`;
  if (selection.productId == null) {
    throw validationError(`Item ${index + 1} is missing a product.`, path, req);
  }
  const product = context.products.get(selection.productId);
  if (!product) {
    throw validationError(
      `Item ${index + 1}: product #${selection.productId} was not found.`,
      path,
      req
    );
  }

  const originalProductId = selection.original
    ? numericProductId(selection.original)
    : null;
  const isExistingProduct = originalProductId === selection.productId;
  if (product.active !== true && !isExistingProduct) {
    throw validationError(
      `Item ${index + 1}: "${product.name ?? `product #${selection.productId}`}" is no longer active — pick another product.`,
      path,
      req
    );
  }
  return { product, productId: selection.productId };
}

function unavailablePriceError(
  productLabel: string,
  path: string,
  req: Parameters<CollectionBeforeChangeHook>[0]["req"]
): ValidationError {
  return validationError(
    `We could not price "${productLabel}" with this combination — please contact us for a quote.`,
    path,
    req
  );
}

/** Quote a not-yet-cached combination through the write-through service. */
async function quoteMissingCombination(args: {
  product: RawProduct;
  productId: number;
  productLabel: string;
  fullOptionIds: number[];
  markup: number;
  priceRefreshDays: unknown;
  path: string;
  req: Parameters<CollectionBeforeChangeHook>[0]["req"];
}): Promise<number> {
  const sinaLiteProductId = args.product.sinaLiteProductId;
  if (
    typeof sinaLiteProductId !== "string" ||
    sinaLiteProductId.trim() === ""
  ) {
    throw unavailablePriceError(args.productLabel, args.path, args.req);
  }
  // Lazy import keeps the write-through service (which imports payload.config)
  // out of the static Orders → hook → config import cycle.
  const { resolveCombinationRetailPrice } = await import("@/lib/prices/quote");
  const quote = await resolveCombinationRetailPrice({
    product: {
      id: args.productId,
      name: args.product.name ?? null,
      sinaLiteProductId,
      optionGroups: (args.product.optionGroups ?? []) as Parameters<
        typeof completeSelection
      >[0]["optionGroups"],
    },
    optionIds: args.fullOptionIds,
    markup: args.markup,
    priceRefreshDays: args.priceRefreshDays,
    deps: { payload: args.req.payload },
  });
  if (quote.price == null) {
    throw unavailablePriceError(args.productLabel, args.path, args.req);
  }
  return quote.price;
}

async function resolveCatalogItem(
  index: number,
  selection: CatalogSelection,
  context: PricingContext,
  req: Parameters<CollectionBeforeChangeHook>[0]["req"]
): Promise<CatalogItemFields> {
  const path = `items.${index}`;
  const { product, productId } = requireActiveProduct(
    index,
    selection,
    context,
    req
  );

  const productLabel = product.name?.trim() || `product #${productId}`;
  if (!Number.isInteger(selection.quantity) || selection.quantity < 1) {
    throw validationError(
      `Quantity for "${productLabel}" must be a positive whole number.`,
      path,
      req
    );
  }

  const priceable = {
    id: Number(product.id),
    name: product.name ?? null,
    optionGroups: product.optionGroups ?? [],
    minQuantity: product.minQuantity ?? null,
    maxQuantity: product.maxQuantity ?? null,
    markup: product.markup ?? null,
  };
  const complete = completeSelection(
    priceable,
    selection.optionIds,
    selection.quantity
  );
  if (!complete.ok) throw validationError(complete.error, path, req);

  const categoryRef = relationshipId(product.category);
  const categoryId = categoryRef == null ? Number.NaN : Number(categoryRef);
  const category = Number.isFinite(categoryId)
    ? (context.categories.get(categoryId) ?? null)
    : null;

  const markup = resolveMarkup(product.markup, context.defaultMarkup);
  let lineTotal = storedCombinationPrice(
    context.priceRows.get(productId) ?? [],
    complete.fullOptionIds,
    markup
  );
  if (lineTotal == null) {
    lineTotal = await quoteMissingCombination({
      product,
      productId,
      productLabel,
      fullOptionIds: complete.fullOptionIds,
      markup,
      priceRefreshDays: context.priceRefreshDays,
      path,
      req,
    });
  }

  const designFee = selection.designService ? resolveDesignFee(category) : 0;
  return catalogItemFields(productId, selection.quantity, {
    ok: true,
    lineTotal: roundMoney(lineTotal),
    unitPrice: roundMoney(lineTotal / selection.quantity),
    designFee: roundMoney(designFee),
    selectedOptionIds: complete.selectedOptionIds,
    fullOptionIds: complete.fullOptionIds,
    labels: optionLabelsForIds(priceable, complete.selectedOptionIds),
  });
}

/**
 * Validates + re-prices changed catalog items through the shared write-through
 * quote service (sparse `product-prices` cache; a not-yet-cached combination
 * is quoted once and stored) and recomputes subtotal/discount/tax/total. Runs
 * on create (manual orders) and on update whenever an item's selection changed,
 * a line was added/removed, or the operator edited `totals.shipping` or the
 * order-level discount — so totals never go stale. Partial status/payment
 * updates (and unchanged historical lines) are never blocked by catalogue
 * drift and never rewrite totals.
 */
export const recalculateOrderItems: CollectionBeforeChangeHook<
  OrderLike
> = async ({ data, originalDoc, operation, req }) => {
  if (!data) return data;
  if (!Array.isArray(data.items)) {
    if (operation !== "update" || !originalDoc) return data;
    const originalItems = Array.isArray(originalDoc.items)
      ? (originalDoc.items as OrderItemLike[])
      : [];
    if (originalItems.length === 0) return data;
    if (
      shippingChanged(data, originalDoc) ||
      discountChanged(data, originalDoc)
    ) {
      data.totals = computeOrderTotals(originalItems, data, originalDoc);
    }
    return data;
  }
  const items = data.items;
  if (items.length === 0) return data;
  // Storefront checkout creates (no operator on the local-API request) are
  // already re-priced by checkout and keep their live-quote fallback. An
  // operator-created order is always validated, even if channel is "site".
  const isStorefrontCreate =
    operation === "create" && req.user?.collection !== "users";
  if (isStorefrontCreate) return data;

  if (data.totals && data.totals.shipping === null) {
    data.totals.shipping = 0;
  }

  const originalItems = Array.isArray(originalDoc?.items)
    ? (originalDoc.items as OrderItemLike[])
    : [];
  const { selections, productIds } = collectSelections(
    items,
    originalItems,
    operation as "create" | "update"
  );

  if (selections.size > 0) {
    const context = await loadPricingContext(req.payload, productIds, req);
    const nextItems = await Promise.all(
      items.map(async (item, index) => {
        const selection = selections.get(index);
        if (!selection) return { ...item };
        return {
          ...item,
          ...(await resolveCatalogItem(index, selection, context, req)),
        };
      })
    );

    data.items = nextItems;
    data.totals = computeOrderTotals(nextItems, data, originalDoc);
    return data;
  }

  if (operation === "create") {
    data.totals = computeOrderTotals(items, data, originalDoc);
    return data;
  }

  if (
    itemsArrayChanged(items, originalItems) ||
    shippingChanged(data, originalDoc) ||
    discountChanged(data, originalDoc)
  ) {
    data.totals = computeOrderTotals(items, data, originalDoc);
  }

  return data;
};
