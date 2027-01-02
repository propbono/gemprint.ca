import type { CollectionConfig, Payload } from "payload";
import { bumpPriceRowsVersionAfterCommit } from "../lib/prices/post-commit";
import {
  type OptionGroupLike,
  derivePriceRowLabels,
  rowOptionIds,
} from "../lib/prices/storefront-prices";
import { revalidateStorefrontCache } from "../lib/storefront-revalidate";
import { isAdminOrOperator } from "../payload/access";
import { productPriceSyncEndpoints } from "../payload/product-price-sync-endpoint";

/**
 * SinaLite price cache, one sparse row per (product × option combination) that
 * has been quoted.
 *
 * `product-prices` is a **write-through cache**, not a full mirror of the
 * SinaLite matrix (which can be ~21,000 rows per product). A row is written by
 * the shared quote service (`src/lib/prices/quote.ts`) the first time a
 * combination is quoted (`POST /price`), then served from here on every later
 * lookup, keyed by `(product, key)`. The scheduled refresh cron is retired;
 * stale rows self-heal on use, and the dormant refresh endpoint never pulls the
 * full matrix. `basePrice` is wholesale (CAD, 2dp); an operator can set
 * `priceOverride` (a final retail unit price in CAD) which always wins over
 * `basePrice × markup` and which the quote service never overwrites.
 * `manuallyEdited` mirrors `priceOverride != null` via the beforeChange hook so
 * the two stay consistent. `optionLabels`/`displayLabel` store the
 * human-readable option labels resolved at write time (older rows may omit
 * them). Every write bumps the shared Upstash read-cache version for the row's
 * product after its transaction commits.
 *
 * Access is admin/operator only; the storefront/admin readers use the local API
 * with `overrideAccess: true` in a later slice.
 */
type PriceRowPriceFields = {
  priceOverride?: number | null;
  markupOverride?: number | null;
  manuallyEdited?: boolean | null;
};

/** The numeric product id on a price row (relationship may be id or doc). */
function priceRowProductId(value: unknown): number | null {
  if (!value || typeof value !== "object") return null;
  const product = (value as { product?: unknown }).product;
  if (typeof product === "number" && Number.isInteger(product)) return product;
  if (typeof product === "string" && product.trim() !== "") {
    const parsed = Number(product);
    if (Number.isInteger(parsed)) return parsed;
  }
  if (product && typeof product === "object" && "id" in product) {
    const parsed = Number((product as { id?: unknown }).id);
    if (Number.isInteger(parsed)) return parsed;
  }
  return null;
}

function priceRowProductIds(...values: unknown[]): number[] {
  const ids = new Set<number>();
  for (const value of values) {
    const id = priceRowProductId(value);
    if (id != null) ids.add(id);
  }
  return [...ids];
}

function priceFields(value: unknown): PriceRowPriceFields {
  return value && typeof value === "object"
    ? (value as PriceRowPriceFields)
    : {};
}

async function populateDerivedPriceRowLabels(args: {
  next: Record<string, unknown>;
  merged: Record<string, unknown>;
  original: Record<string, unknown>;
  originalDoc: Record<string, unknown> | undefined;
  key: string | null;
  optionIds: number[];
  payload: Payload | undefined;
}): Promise<void> {
  const { next, merged, original, originalDoc, key, optionIds, payload } = args;
  const productId = priceRowProductId(merged);
  const originalProductId = priceRowProductId(originalDoc);
  const originalKey = typeof original.key === "string" ? original.key : null;
  const hasLabels =
    Array.isArray(merged.optionLabels) &&
    typeof merged.displayLabel === "string" &&
    merged.displayLabel.trim() !== "";
  const hasProductName =
    typeof merged.productName === "string" && merged.productName.trim() !== "";
  const needsDerived =
    productId != null &&
    (!originalDoc ||
      productId !== originalProductId ||
      key !== originalKey ||
      !hasLabels ||
      !hasProductName);
  if (!(needsDerived && payload)) return;
  try {
    const product = await payload.findByID({
      collection: "products",
      id: productId,
      depth: 0,
      overrideAccess: true,
      disableErrors: true,
    });
    if (!product) return;
    const derived = derivePriceRowLabels(
      {
        name: (product as { name?: string | null }).name ?? null,
        optionGroups:
          ((product as { optionGroups?: unknown }).optionGroups as
            | OptionGroupLike[]
            | null) ?? null,
      },
      optionIds,
      key
    );
    next.optionLabels = derived.optionLabels;
    next.displayLabel = derived.displayLabel;
    if (derived.productName != null) {
      next.productName = derived.productName;
    }
  } catch {
    // Keep supplied/legacy values if the product lookup fails.
  }
}

/**
 * Keep markupOverride and priceOverride as two sides of one calculation.
 * - markup change -> derive priceOverride = round(basePrice × markup)
 * - priceOverride change -> derive markupOverride = priceOverride ÷ basePrice
 * - basePrice change (SinaLite sync/self-heal) -> re-derive priceOverride from
 *   an existing markupOverride
 * Explicit consistent values for both keys (the admin form's live-linked
 * fields) are trusted as-is.
 */
function applyOverrideCalculation(args: {
  next: Record<string, unknown>;
  incoming: Record<string, unknown>;
  original: Record<string, unknown>;
  merged: Record<string, unknown>;
}): void {
  const { next, incoming, original, merged } = args;
  const base =
    typeof merged.basePrice === "number" &&
    Number.isFinite(merged.basePrice) &&
    merged.basePrice > 0
      ? merged.basePrice
      : null;
  if (base == null) return;

  const hasMarkupKey = Object.prototype.hasOwnProperty.call(
    incoming,
    "markupOverride"
  );
  const hasPriceKey = Object.prototype.hasOwnProperty.call(
    incoming,
    "priceOverride"
  );
  const hasBaseKey = Object.prototype.hasOwnProperty.call(
    incoming,
    "basePrice"
  );
  const rawMarkup = hasMarkupKey
    ? incoming.markupOverride
    : merged.markupOverride;
  const rawPrice = hasPriceKey ? incoming.priceOverride : merged.priceOverride;
  const markupNumber = Number(rawMarkup);
  const markupValid =
    rawMarkup != null && Number.isFinite(markupNumber) && markupNumber > 0;
  const priceNumber = Number(rawPrice);
  const priceValid =
    rawPrice != null && Number.isFinite(priceNumber) && priceNumber >= 0;

  const markupChanged =
    hasMarkupKey &&
    (incoming.markupOverride ?? null) !== (original.markupOverride ?? null);
  const priceChanged =
    hasPriceKey &&
    (incoming.priceOverride ?? null) !== (original.priceOverride ?? null);
  const baseChanged =
    hasBaseKey && (incoming.basePrice ?? null) !== (original.basePrice ?? null);

  if (markupChanged && !priceChanged) {
    next.priceOverride = markupValid ? Math.round(base * markupNumber) : null;
  } else if (priceChanged && !markupChanged) {
    const existingMarkup = Number(original.markupOverride);
    const alreadyConsistent =
      original.markupOverride != null &&
      Number.isFinite(existingMarkup) &&
      existingMarkup > 0 &&
      priceValid &&
      Math.round(base * existingMarkup) === priceNumber;
    if (!alreadyConsistent) {
      next.markupOverride = priceValid
        ? Math.round((priceNumber / base) * 10000) / 10000
        : null;
    }
  } else if (baseChanged && !priceChanged) {
    if (markupValid) {
      next.priceOverride = Math.round(base * markupNumber);
    }
  } else if (hasMarkupKey && !hasPriceKey) {
    next.priceOverride = markupValid ? Math.round(base * markupNumber) : null;
  } else if (hasPriceKey && !hasMarkupKey) {
    next.markupOverride = priceValid
      ? Math.round((priceNumber / base) * 10000) / 10000
      : null;
  }
}

function shouldRevalidatePriceChange({
  doc,
  previousDoc,
  req,
}: {
  doc?: unknown;
  previousDoc?: unknown;
  req?: unknown;
}): boolean {
  if (doc === undefined && previousDoc === undefined && req === undefined) {
    return true;
  }
  const next = priceFields(doc);
  const previous = priceFields(previousDoc);
  if ((next.priceOverride ?? null) !== (previous.priceOverride ?? null)) {
    return true;
  }
  if ((next.markupOverride ?? null) !== (previous.markupOverride ?? null)) {
    return true;
  }
  if ((next.manuallyEdited ?? false) !== (previous.manuallyEdited ?? false)) {
    return true;
  }
  const user =
    req && typeof req === "object"
      ? (req as { user?: unknown }).user
      : undefined;
  return user != null;
}

export const ProductPrices: CollectionConfig = {
  slug: "product-prices",
  labels: {
    singular: "Product Price",
    plural: "Product Prices",
  },
  admin: {
    useAsTitle: "displayLabel",
    listSearchableFields: ["displayLabel", "key", "productName"],
    defaultColumns: [
      "product",
      "displayLabel",
      "key",
      "markupOverride",
      "basePrice",
      "priceOverride",
      "fetchedAt",
    ],
    group: "Products",
    description:
      "Stored price combinations (human-readable labels, wholesale base price, per-row markup and manual price). Search by option label, key or product name.",
  },
  endpoints: productPriceSyncEndpoints,
  access: {
    read: isAdminOrOperator,
    create: isAdminOrOperator,
    update: isAdminOrOperator,
    delete: isAdminOrOperator,
  },
  hooks: {
    afterChange: [
      async ({ doc, previousDoc, req }) => {
        const productIds = priceRowProductIds(doc, previousDoc);
        if (productIds.length > 0) {
          await bumpPriceRowsVersionAfterCommit(productIds, req?.transactionID);
        }
        if (shouldRevalidatePriceChange({ doc, previousDoc, req })) {
          await revalidateStorefrontCache();
        }
      },
    ],
    afterDelete: [
      async ({ doc, req }) => {
        const productIds = priceRowProductIds(doc);
        if (productIds.length > 0) {
          await bumpPriceRowsVersionAfterCommit(productIds, req?.transactionID);
        }
        if (shouldRevalidatePriceChange({ doc, previousDoc: undefined, req })) {
          await revalidateStorefrontCache();
        }
      },
    ],
    beforeChange: [
      async ({ data, originalDoc, req }) => {
        const original = (originalDoc ?? {}) as Record<string, unknown>;
        const incoming = (data ?? {}) as Record<string, unknown>;
        const merged = { ...original, ...incoming };
        const key = typeof merged.key === "string" ? merged.key : null;
        const optionIds = rowOptionIds({
          optionIds: merged.optionIds,
          key,
        });
        const next: Record<string, unknown> = {
          ...incoming,
          manuallyEdited: merged.priceOverride != null,
          ...(optionIds.length > 0 ? { optionIds } : {}),
        };
        applyOverrideCalculation({ next, incoming, original, merged });

        // Keep human-readable labels, the product-name snapshot and search
        // fields populated for legacy rows, manual creates and relation/key
        // edits. Quote writes already supply labels/name, so they skip this
        // extra product lookup.
        await populateDerivedPriceRowLabels({
          next,
          merged,
          original,
          originalDoc: originalDoc as Record<string, unknown> | undefined,
          key,
          optionIds,
          payload: req?.payload,
        });

        return next;
      },
    ],
  },
  fields: [
    {
      name: "product",
      type: "relationship",
      relationTo: "products",
      required: true,
      index: true,
      admin: {
        components: {
          Cell: "@/components/admin/product-price-product-cell#ProductPriceProductCell",
        },
      },
    },
    {
      name: "productName",
      type: "text",
      index: true,
      admin: {
        readOnly: true,
        description:
          "Product name snapshot used for admin search/filtering (filled by the quote/sync write paths and label regeneration).",
      },
    },
    {
      name: "key",
      type: "text",
      required: true,
      index: true,
      admin: {
        description:
          "The SinaLite option key exactly as returned by GET /variants/{id}/{offset}, e.g. 4-5-30-79-93-540.",
      },
    },
    {
      name: "optionIds",
      type: "json",
      admin: {
        readOnly: true,
        description:
          "The SinaLite option ids from `key`, in order (e.g. 4, 5, 30, 79, 93, 540).",
        components: {
          Field: "@/components/admin/read-only-price-field#OptionIdsField",
        },
      },
    },
    {
      name: "optionLabels",
      type: "json",
      admin: {
        readOnly: true,
        description:
          "Human-readable option labels resolved from the product's optionGroups when the row was saved (e.g. Size: 3.5 x 2, Quantity: 250). Older rows are regenerated on migrate/save/sync.",
        components: {
          Field: "@/components/admin/read-only-price-field#OptionLabelsField",
        },
      },
    },
    {
      name: "displayLabel",
      type: "text",
      admin: {
        readOnly: true,
        description:
          'Readable summary of this row\'s options, e.g. "Size: 3.5 x 2, Quantity: 250". Used as the row title and searchable in the list.',
      },
    },
    {
      name: "basePrice",
      type: "number",
      required: true,
      min: 0,
      admin: {
        readOnly: true,
        description:
          "Wholesale SinaLite price (CAD, 2dp), written when the combination is quoted or synced on demand.",
      },
    },
    {
      name: "markupOverride",
      type: "number",
      min: 1,
      admin: {
        description:
          "Per-combination markup. Leave empty to use the product's markup (or the pricing global's defaultMarkup); set a value to override the markup for this option combination only. A final retail Price Override still wins.",
      },
    },
    {
      name: "priceOverride",
      type: "number",
      min: 0,
      admin: {
        description:
          "Leave empty to use basePrice × the applicable markup (row, product or global); set a final retail price to override — stale self-heal and manual sync never overwrite it.",
      },
    },
    {
      name: "manuallyEdited",
      type: "checkbox",
      defaultValue: false,
      admin: {
        readOnly: true,
        description:
          "True whenever priceOverride is set (derived automatically).",
      },
    },
    {
      name: "fetchedAt",
      type: "date",
      admin: {
        readOnly: true,
        description:
          "When the quote, stale self-heal or manual sync last wrote this row's basePrice.",
      },
    },
    {
      name: "syncCurrentPrice",
      type: "ui",
      label: "Sync current price",
      admin: {
        components: {
          Field:
            "@/components/admin/sync-current-price-button#SyncCurrentPriceButton",
        },
      },
    },
  ],
};
