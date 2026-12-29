import type { CollectionConfig } from "payload";
import { revalidateStorefrontCache } from "../lib/storefront-revalidate";
import { isAdminOrOperator } from "../payload/access";

/**
 * Product categories for the catalog (business cards, flyers, signage, ...).
 *
 * Public read stays closed: `read` is operator-only and the storefront reads
 * categories server-side with `overrideAccess: true` (see
 * `src/lib/payload-data.ts`).
 */
export const ProductCategories: CollectionConfig = {
  slug: "product-categories",
  labels: {
    singular: "Product Category",
    plural: "Product Categories",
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
    },
    {
      name: "description",
      type: "textarea",
    },
    {
      name: "designFee",
      type: "number",
      min: 0,
      admin: {
        description: "Flat design-service fee for this category, in CAD",
      },
    },
  ],
};
