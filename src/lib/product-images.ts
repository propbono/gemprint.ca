/**
 * Product photography mapping (rebuild kit).
 *
 * The captain's direction: product surfaces use the rebuild-kit photography
 * (`public/images/products/` and `public/images/categories/`) — code-side,
 * keyed by category and product slug —
 * rather than whatever an operator (or an older seed) left in Payload. That
 * way a missing or stale `product.image` can never drag the old repo imagery
 * back onto a launch product page.
 *
 * The galleries themselves live in `product-images.data.json` (the single
 * authoritative source, also read by the seed in `src/payload/product-seed.mjs`);
 * this module adds pure helpers (no React, no Payload) so both the server page
 * and the unit tests can use it.
 */
import galleries from "./product-images.data.json";

/**
 * Category slug -> ordered gallery images (the first one is the primary).
 * Backed by `product-images.data.json`.
 */
const CATEGORY_GALLERIES: Record<string, readonly string[]> =
  galleries.categories;

/**
 * Product slug -> ordered gallery images, for SKUs whose kit photo is
 * category-wide but not this exact product (e.g. the kit banner shot is a
 * pull-up banner, so the flat 13oz vinyl banner gets its own photography).
 * Backed by `product-images.data.json`.
 */
const PRODUCT_GALLERIES: Record<string, readonly string[]> = galleries.products;

/**
 * Category slug -> category tile photography (kit v2 category shots), used by
 * the category rail / shop-by-category surfaces.
 */
const CATEGORY_CARDS: Record<string, string> = galleries.categoryCards;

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
 * Category tile photo (kit v2 category shot), falling back to the category's
 * product photography when the kit has no category shot for it.
 */
export function categoryCardImageFor(
  categorySlug: string | null | undefined
): string | null {
  if (!categorySlug) return null;
  return CATEGORY_CARDS[categorySlug] ?? CATEGORY_IMAGES[categorySlug] ?? null;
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

export type ImageDimensions = {
  width: number;
  height: number;
};

/**
 * Intrinsic pixel dimensions for the kit photography paths used in the store.
 * Unknown sources return null so callers can omit width/height metadata.
 */
export function imageSizeFor(
  src: string | null | undefined
): ImageDimensions | null {
  if (typeof src !== "string") return null;
  if (src.startsWith("/images/products/")) {
    return { width: 1024, height: 1024 };
  }
  if (src.startsWith("/images/categories/")) {
    return { width: 1152, height: 864 };
  }
  return null;
}
