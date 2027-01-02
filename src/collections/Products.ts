import type { CollectionConfig } from "payload";
import { revalidateStorefrontCache } from "../lib/storefront-revalidate";
import { isAdminOrOperator } from "../payload/access";

/**
 * Catalog products — one row per SinaLite SKU (one substrate/finish).
 *
 * A product belongs to a category, has its own URL (`slug`), and carries that
 * SKU's configurable options directly in `optionGroups` (size, quantity
 * price-breaks, sides, coating/finish, turnaround, …), so the configurator
 * re-prices a combination without re-querying the catalogue.
 *
 * Pricing model: the storefront price is `computeStorefrontPrice` in
 * `src/lib/storefront.ts` — round(sinaLitePrice x markup) — where `markup`
 * defaults to the `pricing` global's `defaultMarkup` (1.6) when this product
 * has no per-product override. Shipping adds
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
    components: {
      views: {
        edit: {
          prices: {
            path: "/prices",
            Component: "@/components/admin/ProductPricesView#ProductPricesView",
            tab: {
              label: "Prices",
              href: "/prices",
              order: 150,
            },
          },
        },
      },
    },
  },
  access: {
    read: isAdminOrOperator,
    create: isAdminOrOperator,
    update: isAdminOrOperator,
    delete: isAdminOrOperator,
  },
  hooks: {
    afterChange: [async () => revalidateStorefrontCache()],
    afterDelete: [async () => revalidateStorefrontCache()],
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
      admin: {
        description:
          "URL path segment under /print-products/<category>/ — editable.",
      },
    },
    {
      name: "category",
      type: "relationship",
      relationTo: "product-categories",
      index: true,
    },
    {
      name: "sinaLiteProductId",
      type: "text",
      required: true,
      admin: {
        description: "The SinaLite catalog id for this product (one SKU).",
      },
    },
    {
      name: "paperFinish",
      type: "text",
      admin: {
        description:
          "Paper & finish shown as the Paper & Finish step, e.g. '14pt + AQ'.",
      },
    },
    {
      name: "basePrice",
      type: "number",
      min: 0,
      admin: {
        description:
          'SinaLite minimum-configuration ("from") price for this SKU. Storefront price = round(basePrice x markup).',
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
      admin: {
        description:
          "This SKU's configurable options (size, qty, sides, coating, turnaround, …) with their SinaLite option ids. Drag order = the stored order = the configurator's display order.",
        components: {
          RowLabel:
            "@/components/admin/option-group-row-label#OptionGroupRowLabel",
        },
      },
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
              "Human-readable label, e.g. Size, Quantity, Printed Sides.",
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
    {
      name: "image",
      type: "text",
      admin: {
        description: "Product image URL or path (e.g. /images/…). Optional.",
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
      name: "description",
      type: "textarea",
    },
  ],
};
