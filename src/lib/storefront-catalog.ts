import { CATEGORIES } from "@/utils/constants";
import { type CatalogCategory, buildCatalog } from "./catalog";
import {
  getActiveCategories,
  getActiveProducts,
  getPricing,
} from "./payload-data";
import { categoryCardImageFor } from "./product-images";
import { DEFAULT_MARKUP } from "./storefront";

/**
 * Server-side catalogue assembly for the storefront surfaces. Resolves category
 * display images from the rebuild-kit category photography (`product-images.ts`,
 * which reads the shared `product-images.data.json` map the product pages and
 * the seed use), falling back to the static
 * `CATEGORIES` map (the existing repo imagery) for the remaining categories.
 * Wires the cached Payload reads into `buildCatalog`. This module is
 * intentionally not imported by the unit tests — it pulls `constants.tsx`
 * (which renders react-icons at module scope).
 */
const categoryImages = new Map<string, string | null>(
  CATEGORIES.map((category) => [
    category.category,
    categoryCardImageFor(category.category) ?? category.images[0]?.href ?? null,
  ])
);

export async function getStorefrontCatalog(): Promise<CatalogCategory[]> {
  // `strict`: when the database is configured, a read failure is rethrown so
  // the cached pages keep serving the previous good render instead of caching
  // an empty catalogue for the whole revalidate window.
  const [categories, products, pricing] = await Promise.all([
    getActiveCategories(true),
    getActiveProducts(true),
    getPricing(true),
  ]);

  return buildCatalog({
    categories,
    products,
    defaultMarkup: pricing?.defaultMarkup ?? DEFAULT_MARKUP,
    imageFor: (slug) => categoryImages.get(slug) ?? null,
  });
}
