import { logger } from "@/lib/logger";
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
 * missing `DATABASE_URI` still lets the public site build and serve.
 */

export const getActiveProductBySlug = cache(
  async (slug: string, strict = false): Promise<Product | null> => {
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
    } catch (error) {
      logger.error(
        "payload read failed",
        { operation: "getActiveProductBySlug", collection: "products", slug },
        error
      );
      degradeOrRethrow(error, strict);
      return null;
    }
  }
);

const STAGING_DB_NOT_CONFIGURED_MARKER = "staging-db-not-configured";

/**
 * Shared failure policy for the catalogue reads: log and degrade to
 * `[]`/`null` so the public site still builds and serves without a database.
 * When `strict` is set (the cached storefront pages pass it) and a real
 * `DATABASE_URI` is configured, the error is rethrown at request time — Next
 * then keeps serving the previous cached (good) render and retries, rather
 * than caching an empty catalogue for the whole revalidate window. During a
 * production build (and with the staging not-configured sentinel) there is no
 * previous render to preserve, so degrade instead of failing the deploy.
 */
function degradeOrRethrow(error: unknown, strict: boolean): void {
  const databaseUri = process.env.DATABASE_URI;
  const configured =
    typeof databaseUri === "string" &&
    databaseUri.trim().length > 0 &&
    !databaseUri.includes(STAGING_DB_NOT_CONFIGURED_MARKER);
  const isBuild = process.env.NEXT_PHASE === "phase-production-build";
  if (strict && configured && !isBuild) throw error;
}

export const getActiveCategories = cache(
  async (strict = false): Promise<ProductCategory[]> => {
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
    } catch (error) {
      logger.error(
        "payload read failed",
        { operation: "getActiveCategories", collection: "product-categories" },
        error
      );
      degradeOrRethrow(error, strict);
      return [];
    }
  }
);

/** All active products, depth 0 (category as an id), sorted by name. */
export const getActiveProducts = cache(
  async (strict = false): Promise<Product[]> => {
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
    } catch (error) {
      logger.error(
        "payload read failed",
        { operation: "getActiveProducts", collection: "products" },
        error
      );
      degradeOrRethrow(error, strict);
      return [];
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
    } catch (error) {
      logger.error(
        "payload read failed",
        {
          operation: "getActiveProductsByCategory",
          collection: "product-categories",
          categorySlug,
        },
        error
      );
      return [];
    }
  }
);

export const getPricing = cache(
  async (strict = false): Promise<Pricing | null> => {
    try {
      const payload = await getPayload({ config });
      return await payload.findGlobal({
        slug: "pricing",
        overrideAccess: true,
      });
    } catch (error) {
      logger.error(
        "payload read failed",
        { operation: "getPricing", collection: "pricing" },
        error
      );
      degradeOrRethrow(error, strict);
      return null;
    }
  }
);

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
  } catch (error) {
    logger.error(
      "payload read failed",
      {
        operation: "getProductCategoryById",
        collection: "product-categories",
        id,
      },
      error
    );
    return null;
  }
}

/**
 * All stored sparse `product-prices` cache rows for one product (one Payload
 * query). Returns `[]` when the database is unreachable or the product has no
 * cached rows; the write-through quote service then quotes SinaLite once and
 * stores the row.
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
  } catch (error) {
    logger.error(
      "payload read failed",
      {
        operation: "getProductPriceRows",
        collection: "product-prices",
        productId,
      },
      error
    );
    return [];
  }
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
  } catch (error) {
    logger.error(
      "payload read failed",
      { operation: "getActiveProductById", collection: "products", id },
      error
    );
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
  } catch (error) {
    logger.error(
      "payload write failed",
      { operation: "createPrintFileRecord", collection: "print-files" },
      error
    );
    return null;
  }
}

/** Reads a single cookie value out of a raw `Cookie` header. */
function readCookieValue(headers: Headers, name: string): string | null {
  const raw = headers.get("cookie");
  if (!raw) return null;
  for (const part of raw.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() !== name) continue;
    const value = part.slice(eq + 1).trim();
    if (!value) return null;
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  }
  return null;
}

/**
 * True when the request carries a valid `users` (operator) session.
 *
 * Reads candidate tokens straight from the request (an explicit `Authorization:
 * Bearer|JWT <token>` header, else the `${cookiePrefix}-token` admin cookie)
 * and verifies each via `payload.auth({ headers: { Authorization: "JWT ..."
 * } })`. Passing the cookie through Payload's cookie extraction instead would
 * route through the `Origin`-vs-`csrf` allowlist / `Sec-Fetch-Site` fallback,
 * which rejects a plain browser navigation (new tab, preview/deploy origin) —
 * the same class of problem fixed for the customer session in
 * `src/lib/customer-auth.ts`. Only a `users` session is accepted; a customer
 * token (even if somehow placed in this cookie) is rejected.
 */
export async function authenticateOperator(headers: Headers): Promise<boolean> {
  try {
    const payload = await getPayload({ config });
    const tokens: string[] = [];
    const authorization = headers.get("authorization");
    if (authorization) {
      const match = authorization.match(/^(?:Bearer|JWT)\s+(.+)$/i);
      if (match?.[1]) tokens.push(match[1].trim());
    }
    const cookieToken = readCookieValue(
      headers,
      `${payload.config.cookiePrefix ?? "payload"}-token`
    );
    if (cookieToken && !tokens.includes(cookieToken)) {
      tokens.push(cookieToken);
    }
    for (const token of tokens) {
      if (!token) continue;
      try {
        const { user } = await payload.auth({
          headers: new Headers({ Authorization: `JWT ${token}` }),
        });
        if (user?.collection === "users") return true;
      } catch (error) {
        // Try the next candidate token.
        logger.debug(
          "operator token rejected",
          { operation: "authenticateOperator", collection: "users" },
          error
        );
      }
    }
    return false;
  } catch (error) {
    logger.error(
      "payload auth failed",
      { operation: "authenticateOperator", collection: "users" },
      error
    );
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
  } catch (error) {
    logger.error(
      "payload read failed",
      {
        operation: "getExistingPrintFileKeys",
        collection: "print-files",
        count: keys.length,
      },
      error
    );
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
  } catch (error) {
    logger.error(
      "payload read failed",
      { operation: "getPrintFileById", collection: "print-files", id },
      error
    );
    return null;
  }
}
