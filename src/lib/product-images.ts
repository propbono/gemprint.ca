/**
 * Product photography mapping (rebuild kit).
 *
 * The captain's direction: product surfaces use the rebuild-kit photography in
 * `public/images/products/` — code-side, keyed by category and product slug —
 * rather than whatever an operator (or an older seed) left in Payload. That
 * way a missing or stale `product.image` can never drag the old repo imagery
 * back onto a launch product page.
 *
 * Pure data + pure helpers (no React, no Payload) so both the server page and
 * the unit tests can use it.
 */

/** Category slug -> ordered gallery images (the first one is the primary). */
const CATEGORY_GALLERIES: Record<string, readonly string[]> = {
  "business-cards": [
    "/images/products/business-cards.webp",
    "/images/products/business-cards-flatlay.webp",
    "/images/products/business-cards-hand.webp",
  ],
  postcards: ["/images/products/postcards.webp"],
  flyers: ["/images/products/flyers.webp"],
  brochures: ["/images/products/brochures.webp"],
  "real-estate-signs": ["/images/products/lawn-signs.webp"],
  "banners-signage": ["/images/products/banners.webp"],
  "ncr-forms": [
    "/images/products/ncr-forms.webp",
    "/images/products/ncr-forms-detail.webp",
  ],
};

/**
 * Product slug -> ordered gallery images, for SKUs whose kit photo is
 * category-wide but not this exact product (e.g. the kit banner shot is a
 * pull-up banner, so the flat 13oz vinyl banner gets its own photography).
 */
const PRODUCT_GALLERIES: Record<string, readonly string[]> = {
  "banners-13oz-matte-vinyl": ["/images/products/vinyl-banners.webp"],
};

/** Category slug -> primary image (the seed's `product.image` fallback). */
export const CATEGORY_IMAGES: Record<string, string> = Object.fromEntries(
  Object.entries(CATEGORY_GALLERIES).map(([category, images]) => [
    category,
    images[0],
  ])
);

/** Product slug -> primary image for products with dedicated photography. */
export const PRODUCT_IMAGES: Record<string, string> = Object.fromEntries(
  Object.entries(PRODUCT_GALLERIES).map(([slug, images]) => [slug, images[0]])
);

function dedupe(images: readonly (string | null | undefined)[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const image of images) {
    if (typeof image !== "string" || image.length === 0) continue;
    if (seen.has(image)) continue;
    seen.add(image);
    out.push(image);
  }
  return out;
}

/**
 * Ordered gallery images for a product.
 *
 * A product-level kit gallery wins, then the category kit gallery. Only when
 * neither exists (a category the kit has no photography for) does the
 * product's own `image` get used, so launch products never regress to old
 * repo pictures.
 */
export function galleryImagesFor(product: {
  slug?: string | null;
  categorySlug?: string | null;
  image?: string | null;
}): string[] {
  const slug = product.slug ?? null;
  const categorySlug = product.categorySlug ?? null;
  const mapped =
    (slug ? PRODUCT_GALLERIES[slug] : undefined) ??
    (categorySlug ? CATEGORY_GALLERIES[categorySlug] : undefined);
  if (mapped) return dedupe(mapped);
  return dedupe([product.image]);
}

/** The single image that represents a product (gallery, then `image`). */
export function primaryImageFor(product: {
  slug?: string | null;
  categorySlug?: string | null;
  image?: string | null;
}): string | null {
  return galleryImagesFor(product)[0] ?? product.image ?? null;
}

/**
 * The image to seed onto a product row: product-level kit photography first,
 * then the category's kit photo, then whatever the caller passed (so a fresh
 * bootstrap seed picks up the same pictures as the page).
 */
export function seedImageFor(
  categorySlug: string,
  productSlug: string,
  existing?: string | null
): string | undefined {
  return (
    PRODUCT_IMAGES[productSlug] ??
    CATEGORY_IMAGES[categorySlug] ??
    existing ??
    undefined
  );
}
