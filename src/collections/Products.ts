import type { CollectionConfig } from "payload";
import { isAdminOrOperator } from "../payload/access";

/**
 * Catalog products.
 *
 * A `products` row is one storefront product page (e.g. "Business Cards").
 * A product can have several finishes, each of which is a distinct SinaLite
 * SKU — the `variants` array holds one entry per SKU, with that SKU's option
 * groups (size, quantity price-breaks, sides, coating, finishing, turnaround)
 * and their SinaLite option ids, so the configurator can re-price a
 * combination without re-querying the catalogue.
 *
 * Product-level `sinaLiteBasePrice` / `minQuantity` / `maxQuantity` /
 * `turnaroundOptions` are aggregates for listings and SEO ("from" price, the
 * smallest minimum across finishes, etc.).
 *
 * Pricing model: the storefront price is `computeStorefrontPrice` in
 * `src/lib/storefront.ts` — round(sinaLitePrice x markup) — where `markup`
 * defaults to the `pricing` global's `defaultMarkup` (1.6) when this product
 * has no per-product override. The category "from" price applies the same
 * formula to `sinaLiteBasePrice`. Shipping adds
 *   shippingFlatRate + sum(shippingSurcharge)
 * and is waived when the order subtotal reaches `freeShippingThreshold`.
 */
export const Products: CollectionConfig = {
  slug: "products",
  labels: {
    singular: "Product",
    plural: "Products",
  },
  admin: {
    useAsTitle: "name",
    group: "Catalog",
  },
  access: {
    read: isAdminOrOperator,
    create: isAdminOrOperator,
    update: isAdminOrOperator,
    delete: isAdminOrOperator,
  },
  fields: [
    {
      name: "name",
      type: "text",
      required: true,
    },
    {
      name: "slug",
      type: "text",
      required: true,
      unique: true,
    },
    {
      name: "category",
      type: "relationship",
      relationTo: "product-categories",
      index: true,
    },
    {
      name: "sinaLiteBasePrice",
      type: "number",
      min: 0,
      admin: {
        description:
          'SinaLite minimum-configuration ("from") base price across finishes. Storefront price = round(basePrice x markup).',
      },
    },
    {
      name: "minQuantity",
      type: "number",
      min: 0,
      admin: {
        description:
          "Smallest minimum order quantity across the product's finishes.",
      },
    },
    {
      name: "maxQuantity",
      type: "number",
      min: 0,
      admin: {
        description:
          "Largest maximum order quantity across the product's finishes.",
      },
    },
    {
      name: "turnaroundOptions",
      type: "array",
      fields: [
        {
          name: "value",
          type: "text",
          required: true,
        },
      ],
      admin: {
        description:
          "Distinct production turnaround tiers across this product's finishes.",
      },
    },
    {
      name: "markup",
      type: "number",
      min: 1,
      admin: {
        description:
          "Per-product override. Leave empty to use the pricing global's defaultMarkup (1.6).",
      },
    },
    {
      name: "shippingSurcharge",
      type: "number",
      min: 0,
      defaultValue: 0,
      admin: {
        description:
          "Extra shipping cost for bulky items (yard signs, banners), added to the flat rate.",
      },
    },
    {
      name: "active",
      type: "checkbox",
      defaultValue: true,
    },
    {
      name: "variants",
      type: "array",
      admin: {
        description:
          "One entry per SinaLite SKU (finish). Holds that SKU's option groups and option ids.",
      },
      fields: [
        {
          name: "name",
          type: "text",
          required: true,
          admin: {
            description: "Finish / variant label, e.g. '14pt + AQ'.",
          },
        },
        {
          name: "sinaLiteProductId",
          type: "text",
          required: true,
          admin: {
            description: "The SinaLite catalog id for this finish.",
          },
        },
        {
          name: "basePrice",
          type: "number",
          min: 0,
          admin: {
            description: "This finish's minimum-configuration SinaLite price.",
          },
        },
        {
          name: "minQuantity",
          type: "number",
          min: 0,
        },
        {
          name: "maxQuantity",
          type: "number",
          min: 0,
        },
        {
          name: "optionGroups",
          type: "array",
          fields: [
            {
              name: "group",
              type: "text",
              required: true,
              admin: {
                description:
                  "SinaLite group key, e.g. size, qty, Stock, Turnaround.",
              },
            },
            {
              name: "label",
              type: "text",
              admin: {
                description:
                  "Human-readable label, e.g. Size, Quantity, Sides.",
              },
            },
            {
              name: "values",
              type: "array",
              fields: [
                {
                  name: "optionId",
                  type: "number",
                  required: true,
                  admin: {
                    description: "SinaLite option id for this value.",
                  },
                },
                {
                  name: "value",
                  type: "text",
                  required: true,
                },
              ],
            },
          ],
        },
      ],
    },
    {
      name: "description",
      type: "textarea",
    },
  ],
};
