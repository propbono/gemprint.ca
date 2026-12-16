import type { CollectionConfig } from "payload";
import { isAdmin, isAdminOrOperator } from "../payload/access";

/**
 * Admin-panel operators (`admin.user`).
 *
 * Roles:
 * - `admin` — full access, including managing other operators.
 * - `operator` — manages the operational collections (orders, clients,
 *   addresses, products, print files) but cannot manage users.
 */
export const Users: CollectionConfig = {
  slug: "users",
  auth: {
    // 12 hours is plenty for an internal dashboard session.
    tokenExpiration: 60 * 60 * 12,
    maxLoginAttempts: 5,
    lockTime: 10 * 60 * 1000,
  },
  labels: {
    singular: "Operator",
    plural: "Operators",
  },
  admin: {
    useAsTitle: "email",
    group: "Admin",
  },
  access: {
    // Only an admin manages other operators; both roles can read the list so
    // relationship fields (e.g. `orders.createdBy`) can resolve names.
    read: isAdminOrOperator,
    create: isAdmin,
    update: isAdmin,
    delete: isAdmin,
  },
  fields: [
    {
      name: "name",
      type: "text",
    },
    {
      name: "role",
      type: "select",
      required: true,
      defaultValue: "operator",
      options: [
        { label: "Admin", value: "admin" },
        { label: "Operator", value: "operator" },
      ],
    },
  ],
};
