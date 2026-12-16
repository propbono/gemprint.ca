import type { CollectionConfig } from "payload";
import { isAdminOrOperator, isCustomer } from "../payload/access";

/**
 * Customer login (the buyer side of the portal).
 *
 * A `customers` row is one person; its `client` relationship links the login to
 * the company whose orders they may read (see the scoping function in the
 * `orders` collection access). Self-signup is not enabled yet — the portal is
 * a later task — so `create` is operator-only for now.
 */
export const Customers: CollectionConfig = {
  slug: "customers",
  auth: {
    tokenExpiration: 60 * 60 * 24 * 14,
    maxLoginAttempts: 5,
    lockTime: 10 * 60 * 1000,
  },
  labels: {
    singular: "Customer",
    plural: "Customers",
  },
  admin: {
    useAsTitle: "email",
    group: "Customers",
  },
  access: {
    // Customers never enter the admin panel.
    admin: () => false,
    read: (args) => {
      if (isAdminOrOperator(args)) return true;
      if (isCustomer(args)) return { id: { equals: args.req.user?.id } };
      return false;
    },
    create: isAdminOrOperator,
    update: (args) => {
      if (isAdminOrOperator(args)) return true;
      if (isCustomer(args)) return { id: { equals: args.req.user?.id } };
      return false;
    },
    delete: () => false,
  },
  fields: [
    {
      name: "name",
      type: "text",
      required: true,
    },
    {
      name: "company",
      type: "text",
    },
    {
      name: "phone",
      type: "text",
    },
    {
      name: "client",
      type: "relationship",
      relationTo: "clients",
      index: true,
      // The scoping key is set by an operator, never by the customer signing up.
      access: {
        create: isAdminOrOperator,
        update: isAdminOrOperator,
      },
      admin: {
        description:
          "The company this login belongs to. A customer sees only this client's orders.",
      },
    },
  ],
};
