/**
 * Product JSON-LD (schema.org) helpers for the product pages.
 *
 * Google's Merchant listings report flagged the product pages for missing/
 * relative images, empty descriptions and missing offer shipping details, so
 * every value emitted here is normalized to what Merchant listings requires:
 * absolute https image URLs, a guaranteed non-empty description and accurate
 * CA shipping details. Ratings, reviews and the merchant return policy are
 * deliberately omitted until real data (or a captain-confirmed policy) exists.
 */

/** Production origin used for absolute URLs in structured data. */
export const PRODUCT_SITE_URL = "https://gemprint.ca";

/** Fallback description, identical to the one used for page metadata. */
export function fallbackProductDescription(name: string): string {
  return `Order ${name} online — premium printing for Toronto & the GTA. Configure your options for a live price.`;
}

/**
 * A non-empty, trimmed product description, falling back to the metadata
 * description when `product.description` is missing or whitespace-only.
 */
export function productDescriptionFor(product: {
  name: string;
  description?: string | null;
}): string {
  const trimmed = (product.description ?? "").trim();
  if (trimmed.length > 0) return trimmed;
  return fallbackProductDescription(product.name);
}

/**
 * Resolves a product image path to an absolute https URL. Relative paths are
 * resolved against the site origin; already-absolute URLs are kept (http is
 * upgraded to https); non-https or unparseable values resolve to null so a
 * relative or insecure path can never leak into structured data.
 */
export function absoluteHttpsUrl(
  value: string | null | undefined,
  base: string = PRODUCT_SITE_URL
): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed, base);
  } catch {
    return null;
  }
  if (parsed.protocol === "http:") parsed.protocol = "https:";
  if (parsed.protocol !== "https:") return null;
  return parsed.toString();
}

/**
 * Gemprint's real minimum shipping: flat $20 CAD anywhere in Canada (the GTA
 * minimum). The free-over-$250 promotion is cart-level and is not expressed in
 * structured data so the markup never claims a false free-shipping offer.
 */
export function productShippingDetails() {
  return {
    "@type": "OfferShippingDetails",
    shippingDestination: {
      "@type": "DefinedRegion",
      addressCountry: "CA",
    },
    shippingRate: {
      "@type": "MonetaryAmount",
      value: "20.00",
      currency: "CAD",
    },
  };
}

export type ProductJsonLdArgs = {
  name: string;
  description: string;
  image: string | null;
  fromPrice: number | null;
  productUrl: string;
};

/**
 * schema.org `Product` JSON-LD for a product page. `image` is always an
 * absolute https URL; `description` is always non-empty. The offer carries
 * shippingDetails and deliberately has no `hasMerchantReturnPolicy` (pending
 * a captain-confirmed policy) and no fabricated aggregateRating/review.
 */
export function productJsonLd(args: ProductJsonLdArgs) {
  const image = absoluteHttpsUrl(args.image);
  const description =
    args.description.trim().length > 0
      ? args.description.trim()
      : fallbackProductDescription(args.name);

  return {
    "@context": "https://schema.org",
    "@type": "Product",
    name: args.name,
    description,
    ...(image ? { image } : {}),
    brand: { "@type": "Brand", name: "Gemprint" },
    offers:
      args.fromPrice != null
        ? {
            "@type": "Offer",
            price: args.fromPrice,
            priceCurrency: "CAD",
            availability: "https://schema.org/InStock",
            url: args.productUrl,
            shippingDetails: productShippingDetails(),
          }
        : undefined,
  };
}
