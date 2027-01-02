import type { MetadataRoute } from "next";

/**
 * Pure sitemap assembly for the storefront.
 *
 * Kept side-effect free so it is unit-testable without Payload: the route
 * (`src/app/sitemap.ts`) loads the live catalogue and hands the rows here. Only
 * public, indexable routes are emitted (main marketing/policy pages, existing
 * categories and active products). Private pages (account, cart, checkout,
 * confirmation) are deliberately excluded; they are also disallowed in
 * `robots.ts` and marked `noindex`.
 */

export const SITE_URL = "https://gemprint.ca";
export const SITEMAP_URL = `${SITE_URL}/sitemap.xml`;

type SitemapEntry = MetadataRoute.Sitemap[number];
type ChangeFrequency = NonNullable<SitemapEntry["changeFrequency"]>;

const MAIN_PAGES: {
  path: string;
  changeFrequency: ChangeFrequency;
  priority: number;
}[] = [
  { path: "/", changeFrequency: "weekly", priority: 1 },
  { path: "/about", changeFrequency: "monthly", priority: 0.8 },
  { path: "/contact-us", changeFrequency: "monthly", priority: 0.8 },
  { path: "/print-products", changeFrequency: "weekly", priority: 0.9 },
  { path: "/faq", changeFrequency: "monthly", priority: 0.7 },
  {
    path: "/return-refund-policy",
    changeFrequency: "yearly",
    priority: 0.5,
  },
];

/** The subset of a Payload `product-categories` row the sitemap needs. */
export type SitemapCategory = {
  id: number;
  slug: string;
  updatedAt?: string | null;
  createdAt?: string | null;
};

/** The subset of a Payload `products` row the sitemap needs. */
export type SitemapProduct = {
  slug: string;
  active?: boolean | null;
  category?: (number | null) | { id: number } | null;
  updatedAt?: string | null;
  createdAt?: string | null;
};

function lastModifiedFor(
  timestamps: (string | null | undefined)[],
  fallback: Date
): Date {
  for (const timestamp of timestamps) {
    if (!timestamp) continue;
    const date = new Date(timestamp);
    if (!Number.isNaN(date.getTime())) return date;
  }
  return fallback;
}

/**
 * The public marketing/policy pages, used as the fallback when the DB is down.
 * They deliberately omit `lastModified`: a per-request timestamp changes on
 * every crawl, and Google discounts unstable `lastmod` values.
 */
export function mainPageEntries(): MetadataRoute.Sitemap {
  return MAIN_PAGES.map((page) => ({
    url: page.path === "/" ? SITE_URL : `${SITE_URL}${page.path}`,
    changeFrequency: page.changeFrequency,
    priority: page.priority,
  }));
}

function categoryIdOf(product: SitemapProduct): number | null {
  const category = product.category;
  if (category == null) return null;
  if (typeof category === "number") return category;
  return typeof category.id === "number" ? category.id : null;
}

/** Valid catalogue categories, keyed by id, emitting one entry per category. */
function buildCategoryEntries(
  categories: SitemapCategory[],
  allowed: Set<string> | null,
  now: Date
): { entries: MetadataRoute.Sitemap; slugById: Map<number, string> } {
  const slugById = new Map<number, string>();
  const entries: MetadataRoute.Sitemap = [];

  for (const category of categories) {
    const slug = category.slug?.trim();
    if (!slug || slugById.has(category.id)) continue;
    if (allowed && !allowed.has(slug)) continue;
    slugById.set(category.id, slug);
    entries.push({
      url: `${SITE_URL}/print-products/${slug}`,
      lastModified: lastModifiedFor(
        [category.updatedAt, category.createdAt],
        now
      ),
      changeFrequency: "weekly",
      priority: 0.9,
    });
  }
  return { entries, slugById };
}

/** One entry per active product whose category is in the emitted set. */
function buildProductEntries(
  products: SitemapProduct[],
  categorySlugById: Map<number, string>,
  now: Date
): MetadataRoute.Sitemap {
  const entries: MetadataRoute.Sitemap = [];
  for (const product of products) {
    if (product.active === false) continue;
    const slug = product.slug?.trim();
    const categoryId = slug ? categoryIdOf(product) : null;
    if (!slug || categoryId == null) continue;
    const categorySlug = categorySlugById.get(categoryId);
    if (!categorySlug) continue;
    entries.push({
      url: `${SITE_URL}/print-products/${categorySlug}/${slug}`,
      lastModified: lastModifiedFor(
        [product.updatedAt, product.createdAt],
        now
      ),
      changeFrequency: "weekly",
      priority: 0.7,
    });
  }
  return entries;
}

export function buildSitemapEntries(args: {
  categories?: SitemapCategory[];
  products?: SitemapProduct[];
  /**
   * Category slugs that resolve to a real storefront page (the static
   * `CATEGORIES` route allowlist). When set, DB categories outside this list
   * are skipped so the sitemap never advertises a 404.
   */
  allowedCategorySlugs?: readonly string[];
  now?: Date;
}): MetadataRoute.Sitemap {
  const now = args.now ?? new Date();
  const allowed = args.allowedCategorySlugs
    ? new Set(args.allowedCategorySlugs)
    : null;
  const { entries: categoryEntries, slugById } = buildCategoryEntries(
    args.categories ?? [],
    allowed,
    now
  );
  const productEntries = buildProductEntries(
    args.products ?? [],
    slugById,
    now
  );
  return [...mainPageEntries(), ...categoryEntries, ...productEntries];
}
