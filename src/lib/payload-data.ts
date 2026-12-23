import type { StoredPriceRow } from "@/lib/prices/storefront-prices";
import type {
  Pricing,
  PrintFile,
  Product,
  ProductCategory,
} from "@/payload-types";
import { getPayload } from "payload";
import { cache } from "react";
import config from "../../payload.config";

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

export const getActiveCategories = cache(
  async (): Promise<ProductCategory[]> => {
    try {
      const payload = await getPayload({ config });
      const result = await payload.find({
        collection: "product-categories",
        depth: 0,
        limit: 100,
        sort: "name",
        overrideAccess: true,
      });
      return result.docs;
    } catch {
      return [];
    }
  }
);

/** All active products, depth 0 (category as an id), sorted by name. */
export const getActiveProducts = cache(async (): Promise<Product[]> => {
  try {
    const payload = await getPayload({ config });
    const result = await payload.find({
      collection: "products",
      where: { active: { equals: true } },
      depth: 0,
      limit: 1000,
      sort: "name",
      overrideAccess: true,
    });
    return result.docs;
  } catch {
    return [];
  }
});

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

/** Operator-only category record read (local API) — used for the design fee. */
export async function getProductCategoryById(
  id: number
): Promise<ProductCategory | null> {
  try {
    const payload = await getPayload({ config });
    return await payload.findByID({
      collection: "product-categories",
      id,
      depth: 0,
      overrideAccess: true,
      disableErrors: true,
    });
  } catch {
    return null;
  }
}

/**
 * All stored SinaLite price-matrix rows for one product (one Payload query).
 * Returns `[]` when the database is unreachable or the product has no rows,
 * so callers fall back to the live SinaLite quote / `basePrice`.
 */
export async function getProductPriceRows(
  productId: number
): Promise<StoredPriceRow[]> {
  try {
    const payload = await getPayload({ config });
    const result = await payload.find({
      collection: "product-prices",
      where: { product: { equals: productId } },
      depth: 0,
      pagination: false,
      overrideAccess: true,
    });
    return result.docs as StoredPriceRow[];
  } catch {
    return [];
  }
}

/**
 * Stored price-matrix rows for a batch of products, grouped by product id —
 * one Payload query (`product in ids`), never N+1. Empty map when the database
 * is unreachable so catalogue builders keep their `basePrice` fallback.
 */
export async function getProductPriceRowsForProducts(
  productIds: number[]
): Promise<Map<number, StoredPriceRow[]>> {
  const grouped = new Map<number, StoredPriceRow[]>();
  const ids = [...new Set(productIds.filter((id) => Number.isInteger(id)))];
  if (ids.length === 0) return grouped;
  try {
    const payload = await getPayload({ config });
    const result = await payload.find({
      collection: "product-prices",
      where: { product: { in: ids } },
      depth: 0,
      pagination: false,
      overrideAccess: true,
    });
    for (const doc of result.docs as (StoredPriceRow & {
      product?: number | { id: number } | null;
    })[]) {
      const product = doc.product;
      const productId =
        typeof product === "number" ? product : (product?.id ?? null);
      if (productId == null) continue;
      const rows = grouped.get(productId) ?? [];
      rows.push(doc);
      grouped.set(productId, rows);
    }
  } catch {
    return new Map();
  }
  return grouped;
}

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

/**
 * Records metadata for an artwork PDF that was already uploaded straight to
 * storage. `filename` is the private storage key; `displayName` is the
 * customer's original file name; `claimToken` is the SHA-256 hash of the
 * random ownership token returned to the uploader. Returns `null` when the
 * database is unreachable, so finalize can report that instead of failing
 * silently.
 */
export async function createPrintFileRecord(input: {
  key: string;
  displayName: string;
  size: number;
  provider: "local" | "s3";
  claimToken: string;
}): Promise<PrintFile | null> {
  try {
    const payload = await getPayload({ config });
    return await payload.create({
      collection: "print-files",
      data: {
        filename: input.key,
        displayName: input.displayName,
        filesize: input.size,
        mimeType: "application/pdf",
        storageProvider: input.provider,
        claimToken: input.claimToken,
      },
      overrideAccess: true,
    });
  } catch {
    return null;
  }
}

/** True when the request carries a valid `users` (operator) session. */
export async function authenticateOperator(headers: Headers): Promise<boolean> {
  try {
    const payload = await getPayload({ config });
    const { user } = await payload.auth({ headers });
    return user?.collection === "users";
  } catch {
    return false;
  }
}

/**
 * Returns the set of `filename` (storage key) values from the supplied keys
 * that already have a `print-files` record, or `null` when the database is
 * unreachable so a caller can fail closed instead of treating "no rows" as
 * "none finalized". Used by the stale-object sweep to avoid deleting artwork
 * that was successfully finalized.
 */
export async function getExistingPrintFileKeys(
  keys: string[]
): Promise<Set<string> | null> {
  if (keys.length === 0) return new Set();
  try {
    const payload = await getPayload({ config });
    const result = await payload.find({
      collection: "print-files",
      where: { filename: { in: keys } },
      limit: keys.length,
      depth: 0,
      overrideAccess: true,
      disableErrors: true,
    });
    return new Set(result.docs.map((doc) => doc.filename));
  } catch {
    return null;
  }
}

/** Operator-only record read for the download route (bypasses access locally). */
export async function getPrintFileById(id: number): Promise<PrintFile | null> {
  try {
    const payload = await getPayload({ config });
    return await payload.findByID({
      collection: "print-files",
      id,
      depth: 0,
      overrideAccess: true,
      disableErrors: true,
    });
  } catch {
    return null;
  }
}
