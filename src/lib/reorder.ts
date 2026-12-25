import type { Order } from "@/payload-types";
import {
  type PriceableProduct,
  completeSelection,
  isDesignServiceSelected,
  optionIdsFromStoredOptions,
  optionLabelsForIds,
  optionSelectionFromOptionIds,
  quantityChoices,
  relationshipId,
} from "./order-items";
import { primaryImageFor } from "./product-images";
import type { StorefrontOptionGroup } from "./storefront";

/**
 * Pure "Order again" helpers.
 *
 * Rebuilding an order never trusts the old order's prices or option labels:
 * each stored item is matched against the CURRENT active product record, its
 * quantity and option ids are re-validated against the current option groups,
 * and only the product identity + chosen quantity/options are carried into a
 * cart-line template. The client then asks `/api/storefront/price` for fresh
 * prices before dispatching the existing cart actions.
 */

export type ReorderProductSource = {
  id: number;
  name: string;
  slug: string;
  sinaLiteProductId: string;
  paperFinish?: string | null;
  image?: string | null;
  shippingSurcharge?: number | null;
  minQuantity?: number | null;
  maxQuantity?: number | null;
  markup?: number | null;
  optionGroups?: StorefrontOptionGroup[] | null;
  categorySlug?: string | null;
  active?: boolean | null;
};

export type ReorderOrderItem = {
  product: Order["items"][number]["product"];
  quantity: number;
  options?: Order["items"][number]["options"];
  designFee?: number | null;
  printFile?: Order["items"][number]["printFile"];
};

export type ReorderLineTemplate = {
  productId: number;
  productName: string;
  productHref: string;
  variantId: string;
  variantName: string;
  optionIds: number[];
  optionLabels: string[];
  options: Record<string, number>;
  categorySlug: string | null;
  shippingSurcharge: number | null;
  quantity: number;
  quantitySteps: number[];
  image: string | null;
  turnaroundLabel: string | null;
  designService: boolean;
  designFee: number | null;
  printFileId: number | null;
  printFileName: string | null;
};

export type ReorderBuildResult = {
  lines: ReorderLineTemplate[];
  skipped: number;
};

export type ReorderActionResult =
  | ({ ok: true } & ReorderBuildResult)
  | { ok: false; error: string };

export type ReorderQuoteRequestBody = {
  productId: number;
  variantId: string;
  optionIds: number[];
  quantity: number;
};

/** Numeric product id from a stored relationship (id or populated object). */
export function orderItemProductId(value: unknown): number | null {
  const id = relationshipId(value);
  const numeric = typeof id === "string" ? Number(id) : id;
  return typeof numeric === "number" && Number.isInteger(numeric)
    ? numeric
    : null;
}

function hasDesignServiceFlag(options: unknown): boolean {
  if (!options || typeof options !== "object" || Array.isArray(options)) {
    return false;
  }
  return (options as { designService?: unknown }).designService === true;
}

/**
 * Prior artwork from a stored order item's `printFile` relationship, limited to
 * the record id + customer-facing display name. A missing/deleted record (or an
 * unpopulated bare id) yields nulls, so the line simply asks for a new upload.
 * The private storage key (`filename`) is never read or exposed.
 */
function priorPrintFile(item: ReorderOrderItem): {
  printFileId: number | null;
  printFileName: string | null;
} {
  const raw = item.printFile;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { printFileId: null, printFileName: null };
  }
  const id = relationshipId(raw);
  const numericId = typeof id === "string" ? Number(id) : id;
  if (numericId == null || !Number.isInteger(numericId) || numericId <= 0) {
    return { printFileId: null, printFileName: null };
  }
  const displayName = (raw as { displayName?: unknown }).displayName;
  return {
    printFileId: numericId,
    printFileName:
      typeof displayName === "string" && displayName.trim().length > 0
        ? displayName.trim()
        : null,
  };
}

function turnaroundLabelFor(
  optionGroups: StorefrontOptionGroup[],
  selection: Record<string, number>
): string | null {
  const group = optionGroups.find(
    (candidate) =>
      candidate.group === "Turnaround" ||
      (candidate.label ?? "").toLowerCase().includes("turnaround")
  );
  if (!group) return null;
  const id = selection[group.group];
  return group.values?.find((value) => value.optionId === id)?.value ?? null;
}

function buildTemplate(
  item: ReorderOrderItem,
  products: Map<number, ReorderProductSource>
): ReorderLineTemplate | null {
  const productId = orderItemProductId(item.product);
  if (productId == null) return null;
  const product = products.get(productId);
  if (!product || product.active === false) return null;

  const categorySlug = product.categorySlug?.trim() || null;
  if (!categorySlug) return null;

  const quantity = Number(item.quantity);
  if (!Number.isInteger(quantity) || quantity < 1) return null;

  const storedOptionIds = optionIdsFromStoredOptions(item.options);
  const complete = completeSelection(
    product as PriceableProduct,
    storedOptionIds,
    quantity
  );
  if (!complete.ok) return null;

  const optionGroups = product.optionGroups ?? [];
  const options = optionSelectionFromOptionIds(
    product,
    complete.selectedOptionIds
  );
  const optionLabels = optionLabelsForIds(product, complete.selectedOptionIds);
  const quantitySteps = quantityChoices(product);
  const designService =
    isDesignServiceSelected(item) || hasDesignServiceFlag(item.options);
  const designFee =
    designService &&
    typeof item.designFee === "number" &&
    Number.isFinite(item.designFee) &&
    item.designFee >= 0
      ? item.designFee
      : null;

  const priorArtwork = priorPrintFile(item);

  return {
    productId: product.id,
    productName: product.name,
    productHref: `/print-products/${categorySlug}/${product.slug}`,
    variantId: product.sinaLiteProductId,
    variantName: (product.paperFinish ?? "").trim(),
    optionIds: complete.selectedOptionIds,
    optionLabels,
    options,
    categorySlug,
    shippingSurcharge: product.shippingSurcharge ?? 0,
    quantity,
    quantitySteps,
    image: primaryImageFor({
      slug: product.slug,
      categorySlug,
      image: product.image ?? null,
    }),
    turnaroundLabel: turnaroundLabelFor(optionGroups, options),
    designService,
    designFee,
    printFileId: priorArtwork.printFileId,
    printFileName: priorArtwork.printFileName,
  };
}

/**
 * Rebuilds cart-line templates from an order's items against live products.
 * Items whose product/category is gone, inactive, or whose option combination
 * or quantity break no longer exists on the current product are skipped and
 * counted in `skipped`.
 */
export function buildReorderTemplates(
  items: ReorderOrderItem[],
  products: ReorderProductSource[]
): ReorderBuildResult {
  const byId = new Map<number, ReorderProductSource>();
  for (const product of products) byId.set(product.id, product);

  const lines: ReorderLineTemplate[] = [];
  let skipped = 0;
  for (const item of items) {
    const template = buildTemplate(item, byId);
    if (!template) {
      skipped += 1;
      continue;
    }
    lines.push(template);
  }
  return { lines, skipped };
}

/**
 * Exact request body for `POST /api/storefront/price` (single-quantity shape).
 * Only ids + quantity — never any old price/amount.
 */
export function reorderQuoteBody(
  template: ReorderLineTemplate
): ReorderQuoteRequestBody {
  return {
    productId: template.productId,
    variantId: template.variantId,
    optionIds: template.optionIds,
    quantity: template.quantity,
  };
}
