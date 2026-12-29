/**
 * Pure catalogue display formatters shared by the storefront search surfaces,
 * the header typeahead and the print-products browse page. Dependency-free so
 * client components can import them without pulling Payload or React.
 */

/** "from $X" label for a product/category price, or "Price on request". */
export function fromPriceLabel(value: number | null | undefined): string {
  if (value == null) return "Price on request";
  return `from $${value.toLocaleString("en-CA")}`;
}

/** "1 format" / "N formats" label for a category's product count. */
export function formatCount(count: number): string {
  return `${count} ${count === 1 ? "format" : "formats"}`;
}
