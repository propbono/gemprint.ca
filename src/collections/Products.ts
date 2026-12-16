import type { CollectionConfig } from "payload";
import { isAdminOrOperator } from "../payload/access";

/**
 * Catalog products.
 *
 * Pricing model: the storefront price is
 *   round(sinaLiteBasePrice x markup)
 * where `markup` defaults to the `pricing` global's `defaultMarkup` (1.6) when
 * this product has no per-product override. Shipping adds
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
      name: "sinaLiteProductId",
      type: "text",
      admin: {
        description: "The SinaLite catalog id for this product.",
      },
    },
    {
      name: "sinaLiteBasePrice",
      type: "number",
      min: 0,
      admin: {
        description:
          "SinaLite base price. Storefront price = round(basePrice x markup).",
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
      name: "options",
      type: "array",
      fields: [
        {
          name: "name",
          type: "text",
          required: true,
        },
        {
          name: "values",
          type: "array",
          fields: [
            {
              name: "value",
              type: "text",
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
