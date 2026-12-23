"use client";

import { useConfig, useField, useFieldPath } from "@payloadcms/ui";

/**
 * Per-line "Download artwork" action, rendered as a `ui` field inside the
 * `orders.items` array. It reads the sibling `printFile` relationship id and
 * links to the operator-only download route
 * (`GET /api/storefront/uploads/download/[id]`), which presigns the private
 * S3/R2 object (or streams the local file in dev) only after verifying an
 * operator session — artwork is never exposed as a public URL.
 */

type PrintFileRef =
  | number
  | string
  | { id?: number | string }
  | null
  | undefined;

function printFileId(value: unknown): number | string | null {
  if (typeof value === "number" || typeof value === "string") return value;
  if (value && typeof value === "object" && "id" in value) {
    const id = (value as { id?: unknown }).id;
    if (typeof id === "number" || typeof id === "string") return id;
  }
  return null;
}

export function OrderItemArtworkDownload() {
  const ownPath = useFieldPath();
  // `ownPath` is e.g. `items.0.artworkDownload`; the sibling is `items.0.printFile`.
  const printFilePath = `${ownPath.replace(/\.artworkDownload$/, "")}.printFile`;
  const { value } = useField<PrintFileRef>({ path: printFilePath });
  const { config } = useConfig();

  const id = printFileId(value);
  if (!id) return null;

  const href = `${config.routes.api ?? "/api"}/storefront/uploads/download/${id}`;

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      style={{
        display: "inline-flex",
        alignItems: "center",
        padding: "6px 12px",
        fontSize: "13px",
        fontWeight: 500,
        borderRadius: "4px",
        border: "1px solid var(--theme-elevation-250, #cbd5e1)",
        color: "var(--theme-elevation-800, #1e293b)",
        textDecoration: "none",
      }}
    >
      Download artwork
    </a>
  );
}
