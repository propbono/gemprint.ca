import type { CollectionConfig } from "payload";
import { isAdminOrOperator } from "../payload/access";

/**
 * Product categories for the catalog (business cards, flyers, signage, ...).
 *
 * Public read is intentionally closed for now: this task only ships the admin
 * and the data model. The storefront task will open read access on products and
 * categories.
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
  ],
};
