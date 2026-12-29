/**
 * Fields of the `Pricing` global the storefront renders. The nightly price
 * refresh rewrites the global with bookkeeping only (timestamp, summary,
 * cursors), so `afterChange` skips revalidation for those writes.
 */
export const PRICING_STOREFRONT_FIELDS = [
  "defaultMarkup",
  "shippingFlatRateGTA",
  "shippingFlatRateOntario",
  "shippingFlatRateOutsideOntario",
  "freeShippingThreshold",
  "shippingNote",
  "priceRefreshDays",
] as const;

type PricingDoc = Record<string, unknown> | null | undefined;

/** True when a storefront-facing field changed (or on the first save). */
export function pricingAffectsStorefront(
  previousDoc: PricingDoc,
  doc: PricingDoc
): boolean {
  if (!previousDoc) return true;
  return PRICING_STOREFRONT_FIELDS.some(
    (field) => (previousDoc[field] ?? null) !== (doc?.[field] ?? null)
  );
}
