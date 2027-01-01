import type { CollectionConfig } from "payload";
import { bumpPriceRowsVersionAfterCommit } from "../lib/prices/post-commit";
import { revalidateStorefrontCache } from "../lib/storefront-revalidate";
import { isAdminOrOperator } from "../payload/access";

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
    useAsTitle: "key",
    defaultColumns: [
      "product",
      "displayLabel",
      "key",
      "basePrice",
      "priceOverride",
      "fetchedAt",
    ],
    group: "Products",
  },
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
          await bumpPriceRowsVersionAfterCommit(
            productIds,
            req?.transactionID
          );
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
          await bumpPriceRowsVersionAfterCommit(
            productIds,
            req?.transactionID
          );
        }
        if (shouldRevalidatePriceChange({ doc, previousDoc: undefined, req })) {
          await revalidateStorefrontCache();
        }
      },
    ],
    beforeChange: [
      ({ data, originalDoc }) => {
        const priceOverride =
          data?.priceOverride !== undefined
            ? data.priceOverride
            : (originalDoc as { priceOverride?: number | null } | undefined)
                ?.priceOverride;
        return {
          ...data,
          manuallyEdited: priceOverride != null,
        };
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
        description:
          "The SinaLite option ids from `key`, in order (e.g. [4, 5, 30, 79, 93, 540]).",
      },
    },
    {
      name: "optionLabels",
      type: "json",
      admin: {
        readOnly: true,
        description:
          "Human-readable option labels resolved from the product's optionGroups when the row was saved (e.g. [{ group, label, optionId, value }]). Older rows may omit this.",
      },
    },
    {
      name: "displayLabel",
      type: "text",
      admin: {
        readOnly: true,
        description:
          'Readable summary of this row\'s options, e.g. "Size: 3.5 x 2, Quantity: 250". Older rows may omit this.',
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
          "Wholesale SinaLite price (CAD, 2dp), written when the combination is quoted.",
      },
    },
    {
      name: "priceOverride",
      type: "number",
      min: 0,
      admin: {
        description:
          "Leave empty to use basePrice × markup; set a final retail price to override, refresh never overwrites it.",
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
          "When the quote or a stale self-heal last wrote this row's basePrice.",
      },
    },
  ],
};
