import config from "../../payload.config";
import { cache } from "react";
import { getPayload } from "payload";
import type { Product, Pricing } from "@/payload-types";

/**
 * Server-side Payload local API reads for the storefront pages.
 *
 * The products collection has operator-only read access, so the public pages
 * bypass it here with the local API (`overrideAccess: true`) — the same
 * convention as `src/payload/seed-products.mjs`. Reads are wrapped in React's
 * `cache` so `generateMetadata` and the page body share one query per request.
 *
 * Every function degrades to `null`/`[]` when the database is unreachable, so a
 * missing `DATABASE_URI` still lets the public site build and serve (the
 * storefront flag gates whether these are even called).
 */

export const getActiveProductBySlug = cache(
  async (slug: string): Promise<Product | null> => {
    try {
      const payload = await getPayload({ config });
      const result = await payload.find({
        collection: "products",
        where: { slug: { equals: slug }, active: { equals: true } },
        depth: 1,
        limit: 1,
        overrideAccess: true,
      });
      return result.docs[0] ?? null;
    } catch {
      return null;
    }
  }
);

export const getActiveProductsByCategory = cache(
  async (categorySlug: string): Promise<Product[]> => {
    try {
      const payload = await getPayload({ config });
      const categories = await payload.find({
        collection: "product-categories",
        where: { slug: { equals: categorySlug } },
        depth: 0,
        limit: 1,
        overrideAccess: true,
      });
      const categoryId = categories.docs[0]?.id;
      if (categoryId == null) return [];
      const products = await payload.find({
        collection: "products",
        where: { category: { equals: categoryId }, active: { equals: true } },
        depth: 0,
        limit: 100,
        sort: "name",
        overrideAccess: true,
      });
      return products.docs;
    } catch {
      return [];
    }
  }
);

export const getPricing = cache(async (): Promise<Pricing | null> => {
  try {
    const payload = await getPayload({ config });
    return await payload.findGlobal({ slug: "pricing", overrideAccess: true });
  } catch {
    return null;
  }
});

/** The product whose markup applies to a SinaLite SKU, used by the price endpoint. */
export async function getActiveProductById(
  id: number
): Promise<Product | null> {
  try {
    const payload = await getPayload({ config });
    return await payload.findByID({
      collection: "products",
      id,
      depth: 0,
      overrideAccess: true,
      disableErrors: true,
    });
  } catch {
    return null;
  }
}
