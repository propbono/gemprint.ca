import type { CollectionConfig } from "payload";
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
 * lookup, keyed by `(product, key)`. The nightly refresh
 * (`src/lib/prices/refresh.ts`) only re-prices the stored rows older than the
 * cadence and never pulls the full matrix. `basePrice` is wholesale (CAD, 2dp);
 * an operator can set `priceOverride` (a final retail unit price in CAD) which
 * always wins over `basePrice × markup` and which the quote service and refresh
 * never overwrite. `manuallyEdited` mirrors `priceOverride != null` via the
 * beforeChange hook so the two stay consistent.
 *
 * Access is admin/operator only; the storefront/admin readers use the local API
 * with `overrideAccess: true` in a later slice.
 */
type PriceRowPriceFields = {
  priceOverride?: number | null;
  manuallyEdited?: boolean | null;
};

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
        if (shouldRevalidatePriceChange({ doc, previousDoc, req })) {
          await revalidateStorefrontCache();
        }
      },
    ],
    afterDelete: [
      async ({ doc, req }) => {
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
      name: "basePrice",
      type: "number",
      required: true,
      min: 0,
      admin: {
        readOnly: true,
        description:
          "Wholesale SinaLite price (CAD, 2dp). Written by the nightly refresh only.",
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
        description: "When the refresh last wrote this row's basePrice.",
      },
    },
  ],
};
