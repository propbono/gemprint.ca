import type { CollectionConfig } from "payload";
import { isAdminOrOperator } from "../payload/access";

/**
 * Artwork uploads (print files) — metadata records only.
 *
 * The actual bytes never flow through Payload's upload machinery: the
 * storefront and the manual-order form upload each PDF straight to private
 * storage (S3/R2 via a presigned PUT, or local disk under
 * `media/print-files` in dev) and `finalize` records the metadata here.
 * `filename` holds the private storage key; `displayName` is the original
 * file name (customer uploads) or sanitised file name (operator uploads)
 * shown to operators.
 *
 * Read access stays operator-only — the public API only ever returns the
 * record id, the display name the customer typed, and (from `finalize`) the
 * uploader's one-time ownership token, never the key or URL.
 */
export const PrintFiles: CollectionConfig = {
  slug: "print-files",
  labels: {
    singular: "Print File",
    plural: "Print Files",
  },
  admin: {
    group: "Orders",
    // Show the file's display name in relationship fields / lists, not the
    // private storage key (`filename`). Payload falls back to the id when
    // `displayName` is unset.
    useAsTitle: "displayName",
  },
  access: {
    // Print files are private artwork: operators only, never customers.
    read: isAdminOrOperator,
    create: isAdminOrOperator,
    update: isAdminOrOperator,
    delete: isAdminOrOperator,
  },
  fields: [
    {
      name: "filename",
      type: "text",
      required: true,
      unique: true,
      admin: {
        description:
          "Private storage key (S3/R2 object key or local path under media/print-files).",
      },
    },
    {
      name: "displayName",
      type: "text",
      admin: {
        description:
          "Original (customer) or sanitised (operator-uploaded) file name, display only.",
      },
    },
    {
      name: "mimeType",
      type: "text",
      defaultValue: "application/pdf",
    },
    {
      name: "filesize",
      type: "number",
      min: 0,
    },
    {
      name: "storageProvider",
      type: "select",
      required: true,
      defaultValue: "local",
      options: [
        { label: "Local disk (dev)", value: "local" },
        { label: "S3 / R2", value: "s3" },
      ],
      admin: {
        description: "Where the bytes were stored by the direct-upload flow.",
      },
    },
    {
      name: "uploadedBy",
      type: "relationship",
      relationTo: "users",
    },
    {
      // SHA-256 hash of the random ownership token returned to the uploader at
      // finalize. Checkout verifies a cart line's token against this hash, so a
      // customer cannot attach someone else's artwork by guessing a record id.
      // The raw token is never persisted; only the uploader's browser holds it.
      name: "claimToken",
      type: "text",
      admin: {
        readOnly: true,
        hidden: true,
        description:
          "SHA-256 hash of the uploader's ownership token (verified at checkout).",
      },
    },
  ],
};
