import { CATEGORIES } from "@/utils/constants";
import { type CatalogCategory, buildCatalog } from "./catalog";
import {
  getActiveCategories,
  getActiveProducts,
  getPricing,
} from "./payload-data";
import { DEFAULT_MARKUP } from "./storefront";

/**
 * Server-side catalogue assembly for the storefront surfaces. Resolves category
 * display images from the rebuild-kit product photography where the kit has a
 * matching category (captain's direction), falling back to the static
 * `CATEGORIES` map (the existing repo imagery) for the remaining categories.
 * Wires the cached Payload reads into `buildCatalog`. This module is
 * intentionally not imported by the unit tests — it pulls `constants.tsx`
 * (which renders react-icons at module scope).
 */
const REBUILD_CATEGORY_IMAGES: Record<string, string> = {
  "business-cards": "/images/products/business-cards.webp",
  flyers: "/images/products/flyers.webp",
  postcards: "/images/products/postcards.webp",
  brochures: "/images/products/brochures.webp",
  "banners-signage": "/images/products/banners.webp",
  "real-estate-signs": "/images/products/lawn-signs.webp",
};

const categoryImages = new Map<string, string | null>(
  CATEGORIES.map((category) => [
    category.category,
    REBUILD_CATEGORY_IMAGES[category.category] ??
      category.images[0]?.href ??
      null,
  ])
);

export async function getStorefrontCatalog(): Promise<CatalogCategory[]> {
  const [categories, products, pricing] = await Promise.all([
    getActiveCategories(),
    getActiveProducts(),
    getPricing(),
  ]);

  return buildCatalog({
    categories,
    products,
    defaultMarkup: pricing?.defaultMarkup ?? DEFAULT_MARKUP,
    imageFor: (slug) => categoryImages.get(slug) ?? null,
  });
}
