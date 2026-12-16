import type { CollectionConfig } from "payload";
import { isAdminOrOperator } from "../payload/access";

/**
 * A client is a company (the scoping key for customer orders).
 */
export const Clients: CollectionConfig = {
  slug: "clients",
  labels: {
    singular: "Client",
    plural: "Clients",
  },
  admin: {
    useAsTitle: "name",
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
      name: "name",
      type: "text",
      required: true,
    },
    {
      name: "email",
      type: "text",
    },
    {
      name: "phone",
      type: "text",
    },
    {
      name: "notes",
      type: "textarea",
    },
    {
      name: "contacts",
      type: "array",
      fields: [
        {
          name: "name",
          type: "text",
        },
        {
          name: "email",
          type: "text",
        },
        {
          name: "phone",
          type: "text",
        },
        {
          name: "role",
          type: "text",
        },
      ],
    },
  ],
};
