import type { CollectionConfig } from "payload";
import { isAdminOrOperator } from "../payload/access";

/**
 * Artwork PDF uploads (print files).
 *
 * Dev storage is local disk under `media/print-files`. Production storage
 * (S3 / R2 / Vercel Blob with presigned direct upload for large PDFs) is a
 * documented placeholder — wire the relevant `@payloadcms/storage-*` adapter
 * here when the environment is provisioned. See README "Print-file storage".
 */
export const PrintFiles: CollectionConfig = {
  slug: "print-files",
  labels: {
    singular: "Print File",
    plural: "Print Files",
  },
  admin: {
    group: "Orders",
  },
  access: {
    // Print files are private artwork: operators only, never customers.
    read: isAdminOrOperator,
    create: isAdminOrOperator,
    update: isAdminOrOperator,
    delete: isAdminOrOperator,
  },
  upload: {
    staticDir: "media/print-files",
    mimeTypes: ["application/pdf", "image/*"],
    // Large print PDFs are expected; disable image-specific processing.
    focalPoint: false,
    crop: false,
  },
  fields: [
    {
      name: "uploadedBy",
      type: "relationship",
      relationTo: "users",
    },
  ],
};
