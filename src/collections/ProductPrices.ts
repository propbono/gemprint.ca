import type { CollectionConfig } from "payload";
import { isAdminOrOperator } from "../payload/access";

/**
 * SinaLite price matrix, one row per (product × option combination).
 *
 * The nightly refresh (`src/lib/prices/refresh.ts`) pulls SinaLite's
 * `GET /variants/{id}/{offset}` matrix and upserts rows here keyed by
 * `(product, key)`. `basePrice` is wholesale (CAD, 2dp) and is written by the
 * refresh only; an operator can set `priceOverride` (a final retail unit price
 * in CAD) which always wins over `basePrice × markup` and which the refresh
 * never overwrites. `manuallyEdited` mirrors `priceOverride != null` via the
 * beforeChange hook so the two stay consistent.
 *
 * Access is admin/operator only; the storefront/admin readers use the local API
 * with `overrideAccess: true` in a later slice.
 */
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
