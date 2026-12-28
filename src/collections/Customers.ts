import type { CollectionConfig } from "payload";
import { CUSTOMER_AUTH_TOKEN_EXPIRATION_SECONDS } from "../lib/customer-session";
import {
  CUSTOMER_PASSWORD_RESET_EXPIRATION_MS,
  buildCustomerPasswordResetEmailForToken,
} from "../lib/password-reset";
import { isAdminOrOperator, isCustomer } from "../payload/access";

/**
 * Customer login (the buyer side of the storefront).
 *
 * A `customers` row is one person; its `client` relationship links the login to
 * the company whose orders they may read (see the scoping function in the
 * `orders` collection access). `create` stays operator-only; storefront
 * self-signup goes through `src/actions/account.ts`, which uses the local API
 * with `overrideAccess: true` and links a new `clients` row.
 */
export const Customers: CollectionConfig = {
  slug: "customers",
  auth: {
    tokenExpiration: CUSTOMER_AUTH_TOKEN_EXPIRATION_SECONDS,
    maxLoginAttempts: 5,
    lockTime: 10 * 60 * 1000,
    forgotPassword: {
      expiration: CUSTOMER_PASSWORD_RESET_EXPIRATION_MS,
      // Payload generates, expires and invalidates the token itself; this only
      // replaces the admin reset link with our public customer reset page.
      generateEmailHTML: ({ token, user } = {}) => {
        const email = typeof user?.email === "string" ? user.email : "";
        const name = typeof user?.name === "string" ? user.name : undefined;
        if (!(token && email)) {
          return "<p>We could not build your Gemprint password reset link. Please request a new one.</p>";
        }
        return buildCustomerPasswordResetEmailForToken({
          token,
          email,
          name,
        });
      },
      generateEmailSubject: () => "Reset your Gemprint password",
    },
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
      // Customers can never set or change their `client` through the API — it
      // is assigned by an operator, or by the self-signup action (which creates
      // a fresh `clients` row) via `overrideAccess`.
      access: {
        create: isAdminOrOperator,
        update: isAdminOrOperator,
      },
      admin: {
        description:
          "The company this login belongs to. A customer sees only this client's orders.",
      },
    },
    {
      name: "emailVerified",
      type: "checkbox",
      defaultValue: true,
      index: true,
      // Only the self-signup action creates unverified accounts (it writes
      // `emailVerified: false` explicitly). Operator-created and pre-existing
      // customers default to verified so they are never locked out.
      access: {
        create: isAdminOrOperator,
        update: isAdminOrOperator,
        read: () => true,
      },
      admin: {
        description:
          "Whether the customer confirmed their email via the verification link. Self-signups start unchecked; operator-created and pre-existing customers are verified.",
      },
    },
    {
      name: "emailVerificationToken",
      type: "text",
      // Stores the SHA-256 hash of the emailed token (never the raw token).
      // Retained after verification so a replayed link resolves idempotently
      // without another write; rotated on each resend.
      access: {
        create: isAdminOrOperator,
        update: isAdminOrOperator,
        read: isAdminOrOperator,
      },
      admin: {
        hidden: true,
      },
    },
    {
      name: "emailVerificationExpiration",
      type: "date",
      // The verification link's expiry; retained after verification so a
      // replayed link keeps resolving idempotently until it expires.
      access: {
        create: isAdminOrOperator,
        update: isAdminOrOperator,
        read: isAdminOrOperator,
      },
      admin: {
        hidden: true,
      },
    },
  ],
};
