/** A raw value as Next.js hands it over from `searchParams` (`?q=a&q=b` → array). */
export type SearchQueryParam = string | string[] | undefined | null;

/**
 * Safe first-value parse for any `searchParams` value: handles the
 * `string[]` shape Next.js produces for repeated params (`?q=a&q=b`) by taking
 * the first value, so no page ever calls `.trim()` on an array (HTTP 500).
 */
export function firstQueryValue(value: SearchQueryParam): string {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}
