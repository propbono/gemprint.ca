import type { CollectionConfig } from "payload";
import { isAdminOrOperator } from "../payload/access";

/**
 * Postal addresses for billing, shipping, and ad-hoc walk-in orders.
 */
export const Addresses: CollectionConfig = {
  slug: "addresses",
  labels: {
    singular: "Address",
    plural: "Addresses",
  },
  admin: {
    useAsTitle: "line1",
    group: "Customers",
  },
  access: {
    read: isAdminOrOperator,
    create: isAdminOrOperator,
    update: isAdminOrOperator,
    delete: isAdminOrOperator,
  },
  fields: [
    {
      name: "client",
      type: "relationship",
      relationTo: "clients",
      index: true,
    },
    {
      name: "label",
      type: "select",
      defaultValue: "shipping",
      options: [
        { label: "Billing", value: "billing" },
        { label: "Shipping", value: "shipping" },
        { label: "Other", value: "other" },
      ],
    },
    {
      name: "recipient",
      type: "text",
    },
    {
      name: "line1",
      type: "text",
      required: true,
    },
    {
      name: "line2",
      type: "text",
    },
    {
      name: "city",
      type: "text",
    },
    {
      name: "province",
      type: "text",
    },
    {
      name: "postalCode",
      type: "text",
    },
    {
      name: "country",
      type: "text",
      defaultValue: "Canada",
    },
  ],
};
