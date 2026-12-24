import type { CollectionConfig } from "payload";
import { isAdminOrOperator } from "../payload/access";

/**
 * DB-backed pending-upload records for the storefront artwork upload flow and
 * the operator manual-order artwork upload flow.
 *
 * `init` creates a `pending` row keyed by the storage key it just minted;
 * `finalize` promotes it to `ready` once the object is verified and recorded.
 * The pending quota counts only non-expired `pending` rows per client key
 * (storefront: client IP; manual order: `operator:<id>`), and the sweep
 * deletes only expired `pending` rows (plus their stored objects) — a `ready`
 * row means the upload was finalized, so its object is never swept.
 *
 * The records live in Postgres rather than a process-local Map, which is what
 * lets `init`, `finalize`, and the sweep agree across serverless instances.
 */
export const PendingUploads: CollectionConfig = {
  slug: "pending-uploads",
  labels: {
    singular: "Pending Upload",
    plural: "Pending Uploads",
  },
  admin: {
    group: "Orders",
    hidden: true,
    useAsTitle: "storageKey",
  },
  access: {
    read: isAdminOrOperator,
    create: () => false,
    update: () => false,
    delete: () => false,
  },
  fields: [
    {
      name: "storageKey",
      type: "text",
      required: true,
      unique: true,
      admin: {
        description: "Private storage key minted by the upload init endpoint.",
      },
    },
    {
      name: "clientKey",
      type: "text",
      required: true,
      index: true,
      admin: {
        description:
          "Client IP (storefront) or operator key (manual order) that reserved the pending slot.",
      },
    },
    {
      name: "expiresAt",
      type: "date",
      required: true,
      index: true,
      admin: {
        description: "When the pending reservation lapses.",
      },
    },
    {
      name: "status",
      type: "select",
      required: true,
      defaultValue: "pending",
      options: [
        { label: "Pending", value: "pending" },
        { label: "Ready", value: "ready" },
      ],
      admin: {
        description:
          "Pending counts against the quota and is sweepable; ready is not.",
      },
    },
  ],
};
