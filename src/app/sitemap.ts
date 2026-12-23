import { getActiveCategories, getActiveProducts } from "@/lib/payload-data";
import { buildSitemapEntries } from "@/lib/sitemap";
import { CATEGORIES } from "@/utils/constants";
import type { MetadataRoute } from "next";

/**
 * Live storefront sitemap: main pages, every existing catalogue category and
 * every active product (`/print-products/<category>/<product>`). Revalidated
 * hourly so catalogue edits appear without a redeploy. If the database is
 * unreachable during a build or request, the builder degrades to the static
 * main pages instead of failing.
 */
export const revalidate = 3600;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  // Only category slugs that have a real storefront route (and thus return
  // 200) are eligible; anything else in the DB would be a 404 in the sitemap.
  const allowedCategorySlugs = CATEGORIES.map((category) => category.category);
  try {
    const [categories, products] = await Promise.all([
      getActiveCategories(),
      getActiveProducts(),
    ]);
    return buildSitemapEntries({
      categories,
      products,
      allowedCategorySlugs,
    });
  } catch {
    return buildSitemapEntries({ allowedCategorySlugs });
  }
}
