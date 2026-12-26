import { DEFAULT_SHIPPING_PRICING } from "@/lib/checkout";
import { ogImageUrl } from "@/utils/ogImageUrl";

/**
 * Product JSON-LD (schema.org) helpers for the product pages.
 *
 * Google's Merchant listings report flagged the product pages for missing/
 * relative images, empty descriptions and missing offer shipping details, so
 * every value emitted here is normalized to what Merchant listings requires:
 * absolute https image URLs, a guaranteed non-empty description, accurate
 * CA shipping details and the published merchant return policy. Ratings and
 * reviews are deliberately omitted because there is no real data for them.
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

const GTA_POSTAL_CODE_PREFIXES = ["L", "M"];
const ONTARIO_POSTAL_CODE_PREFIXES = ["K", "N", "P"];
const OUTSIDE_ONTARIO_POSTAL_CODE_PREFIXES = [
  "A",
  "B",
  "C",
  "E",
  "G",
  "H",
  "J",
  "R",
  "S",
  "T",
  "V",
  "X",
  "Y",
];

function shippingRegion(postalCodePrefix: string) {
  return {
    "@type": "DefinedRegion",
    addressCountry: "CA",
    postalCodePrefix,
  };
}

function shippingRate(amount: number) {
  return {
    "@type": "MonetaryAmount",
    value: amount.toFixed(2),
    currency: "CAD",
  };
}

export function productShippingDetails() {
  const pricing = DEFAULT_SHIPPING_PRICING;
  return [
    ...GTA_POSTAL_CODE_PREFIXES.map((postalCodePrefix) => ({
      "@type": "OfferShippingDetails",
      shippingDestination: shippingRegion(postalCodePrefix),
      shippingRate: shippingRate(pricing.shippingFlatRateGTA),
    })),
    ...ONTARIO_POSTAL_CODE_PREFIXES.map((postalCodePrefix) => ({
      "@type": "OfferShippingDetails",
      shippingDestination: shippingRegion(postalCodePrefix),
      shippingRate: shippingRate(pricing.shippingFlatRateOntario),
    })),
    ...OUTSIDE_ONTARIO_POSTAL_CODE_PREFIXES.map((postalCodePrefix) => ({
      "@type": "OfferShippingDetails",
      shippingDestination: shippingRegion(postalCodePrefix),
      shippingRate: shippingRate(pricing.shippingFlatRateOutsideOntario),
    })),
  ];
}

/** Absolute URL of the published Return & Refund Policy page. */
export const MERCHANT_RETURN_POLICY_URL = `${PRODUCT_SITE_URL}/return-refund-policy`;

/**
 * schema.org `MerchantReturnPolicy` for the storefront. Gemprint custom-prints
 * every order to the customer's specifications, so there is no customer return
 * window. The linked policy page's defect remedies and pre-production
 * cancellation refunds are not returns, so MerchantReturnNotPermitted is the
 * accurate category.
 */
export function merchantReturnPolicy() {
  return {
    "@type": "MerchantReturnPolicy",
    applicableCountry: "CA",
    returnPolicyCategory: "https://schema.org/MerchantReturnNotPermitted",
    merchantReturnLink: MERCHANT_RETURN_POLICY_URL,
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
 * shippingDetails and the merchant return policy and has no fabricated
 * aggregateRating/review.
 */
export function productJsonLd(args: ProductJsonLdArgs) {
  const description =
    args.description.trim().length > 0
      ? args.description.trim()
      : fallbackProductDescription(args.name);
  const image =
    absoluteHttpsUrl(args.image) ??
    absoluteHttpsUrl(ogImageUrl({ title: args.name, description }));

  return {
    "@context": "https://schema.org",
    "@type": "Product",
    name: args.name,
    description,
    image,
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
            hasMerchantReturnPolicy: merchantReturnPolicy(),
          }
        : undefined,
  };
}
