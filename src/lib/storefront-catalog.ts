import { CATEGORIES } from "@/utils/constants";
import { type CatalogCategory, buildCatalog } from "./catalog";
import {
  getActiveCategories,
  getActiveProducts,
  getPricing,
  getProductPriceRowsForProducts,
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
  const [categories, products, pricing] = await Promise.all([
    getActiveCategories(),
    getActiveProducts(),
    getPricing(),
  ]);
  // One batch query for every product's stored SinaLite price rows; products
  // with no rows fall back to `basePrice × markup` inside `buildCatalog`.
  const priceRowsByProduct = await getProductPriceRowsForProducts(
    products.map((product) => product.id)
  );

  return buildCatalog({
    categories,
    products,
    defaultMarkup: pricing?.defaultMarkup ?? DEFAULT_MARKUP,
    imageFor: (slug) => categoryImages.get(slug) ?? null,
    priceRowsByProduct,
  });
}
