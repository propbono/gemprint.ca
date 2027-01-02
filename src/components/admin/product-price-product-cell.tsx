"use client";

import type { DefaultCellComponentProps } from "payload";

/**
 * List cell for a Product Prices row's Product column. Payload's default
 * relationship cell can render `<no product>` when the relation is not
 * populated (or points at a missing row); fall back to the stored
 * `productName` snapshot and then a readable product id instead.
 */
export function productPriceCellLabel(
  cellData: unknown,
  rowData?: Record<string, unknown>
): string {
  if (cellData && typeof cellData === "object") {
    const name = (cellData as { name?: unknown }).name;
    if (typeof name === "string" && name.trim() !== "") return name.trim();
  }
  const snapshot = rowData?.productName;
  if (typeof snapshot === "string" && snapshot.trim() !== "") {
    return snapshot.trim();
  }
  if (typeof cellData === "number" || typeof cellData === "string") {
    return `Product #${cellData}`;
  }
  if (cellData && typeof cellData === "object" && "id" in cellData) {
    const id = (cellData as { id?: unknown }).id;
    if (typeof id === "number" || typeof id === "string") {
      return `Product #${id}`;
    }
  }
  return "Unknown product";
}

export function ProductPriceProductCell({
  cellData,
  rowData,
}: DefaultCellComponentProps) {
  return <span>{productPriceCellLabel(cellData, rowData)}</span>;
}
