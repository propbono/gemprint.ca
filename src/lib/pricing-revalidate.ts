/**
 * Fields of the `Pricing` global the storefront renders. Price refresh
 * bookkeeping writes (timestamp, summary, cursors) change nothing rendered, so
 * `afterChange` skips revalidation for those writes.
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
