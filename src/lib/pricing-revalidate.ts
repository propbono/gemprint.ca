/**
 * Which `Pricing` global updates actually change what the storefront renders.
 *
 * The nightly SinaLite price refresh rewrites the global several times a night
 * with bookkeeping only (`lastPriceRefreshAt`, `lastPriceRefreshSummary`,
 * `priceRefreshCursor`, `priceFromCursor`) while it batches through the
 * catalogue. Those writes do not change any storefront-facing price or
 * shipping setting, so the `afterChange` hook skips the cache invalidation for
 * them instead of purging the cached storefront pages on every batch.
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

/**
 * True when a storefront-facing field changed (or when there is no previous
 * document to compare against, e.g. the first save) — false for bookkeeping-only
 * writes such as the nightly refresh cursors and timestamp.
 */
export function pricingAffectsStorefront(
  previousDoc: PricingDoc,
  doc: PricingDoc
): boolean {
  if (!previousDoc) return true;
  return PRICING_STOREFRONT_FIELDS.some(
    (field) => (previousDoc[field] ?? null) !== (doc?.[field] ?? null)
  );
}
