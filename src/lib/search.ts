/**
 * Pure catalogue search shared by the `/search` results page and the header
 * typeahead (Option B + Option C). No React, no Payload, no browser APIs — so
 * the matcher, ranking, query parsing and display truncation are unit-testable
 * in isolation.
 *
 * Matching rules:
 * - The query is trimmed, lower-cased and whitespace-collapsed.
 * - Every whitespace-separated token must appear in the candidate (AND match)
 *   across its searchable text: product name + description + category name, or
 *   category name + description + blurb.
 * - Ranking is deterministic: name-prefix > name-contains > all tokens in the
 *   name > matched through the description/blurb; ties keep catalogue order.
 */

/** A raw value as Next.js hands it over from `searchParams` (`?q=a&q=b` → array). */
export type SearchQueryParam = string | string[] | undefined | null;

export type SearchableProduct = {
  slug: string;
  name: string;
  description?: string | null;
  image?: string | null;
  fromPrice?: number | null;
};

export type SearchableCategory<
  TProduct extends SearchableProduct = SearchableProduct,
> = {
  slug: string;
  name: string;
  description?: string | null;
  blurb?: string | null;
  image?: string | null;
  fromPrice?: number | null;
  products: TProduct[];
};

export type ProductSearchHit<
  TProduct extends SearchableProduct = SearchableProduct,
> = {
  product: TProduct;
  category: { slug: string; name: string; image: string | null };
  /** Direct product page: `/print-products/<category>/<product>`. */
  href: string;
  score: number;
};

export type CategorySearchHit<
  TCategory extends SearchableCategory = SearchableCategory,
> = {
  category: TCategory;
  href: string;
  score: number;
};

export type SearchResults<
  TProduct extends SearchableProduct = SearchableProduct,
  TCategory extends SearchableCategory<TProduct> = SearchableCategory<TProduct>,
> = {
  /** Trimmed, original-case query (safe to echo). */
  rawQuery: string;
  /** Normalised query used for matching ("" when empty). */
  query: string;
  tokens: string[];
  products: ProductSearchHit<TProduct>[];
  categories: CategorySearchHit<TCategory>[];
  total: number;
};

export type TypeaheadRow<
  TProduct extends SearchableProduct = SearchableProduct,
  TCategory extends SearchableCategory<TProduct> = SearchableCategory<TProduct>,
> =
  | { kind: "product"; hit: ProductSearchHit<TProduct> }
  | { kind: "category"; hit: CategorySearchHit<TCategory> };

/** Longest query the search inputs accept (`maxLength`). */
export const MAX_QUERY_LENGTH = 100;

/** Longest query echoed back in headings/copy before it is ellipsised. */
export const MAX_DISPLAY_QUERY_LENGTH = 60;

/** Default number of rows in the header typeahead dropdown. */
export const TYPEAHEAD_LIMIT = 6;

const SCORE_NAME_PREFIX = 300;
const SCORE_NAME_CONTAINS = 200;
const SCORE_NAME_TOKENS = 150;
const SCORE_TEXT = 100;

/**
 * Safe first-value parse for any `searchParams` value: handles the
 * `string[]` shape Next.js produces for repeated params (`?q=a&q=b`) by taking
 * the first value, so no page ever calls `.trim()` on an array (HTTP 500).
 */
export function firstQueryValue(value: SearchQueryParam): string {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

function normalizeText(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

/** Trim + collapse whitespace while keeping the original casing (for echoing). */
export function cleanQuery(raw: string): string {
  return raw.trim().replace(/\s+/g, " ");
}

/** Normalise a query for matching: trimmed, lower-cased, whitespace-collapsed. */
export function normalizeQuery(raw: string): string {
  return normalizeText(raw);
}

/**
 * Shorten a long query for display (e.g. a heading echo): at most `max`
 * characters plus an ellipsis. Callers keep the full text in a `title` attr.
 */
export function truncateQuery(
  display: string,
  max: number = MAX_DISPLAY_QUERY_LENGTH
): string {
  const clean = cleanQuery(display);
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max).trimEnd()}…`;
}

function joinParts(parts: (string | null | undefined)[]): string {
  return parts
    .map((part) => (part ?? "").trim())
    .filter((part) => part.length > 0)
    .join(" ");
}

/**
 * Score a candidate against the normalised query, or `null` when any token is
 * missing (token AND-match).
 */
function scoreCandidate(
  query: string,
  tokens: string[],
  name: string,
  extra: string
): number | null {
  const nameText = normalizeText(name);
  const text = extra ? `${nameText} ${normalizeText(extra)}` : nameText;
  if (!tokens.every((token) => text.includes(token))) return null;
  if (nameText.startsWith(query)) return SCORE_NAME_PREFIX;
  if (nameText.includes(query)) return SCORE_NAME_CONTAINS;
  if (tokens.every((token) => nameText.includes(token))) {
    return SCORE_NAME_TOKENS;
  }
  return SCORE_TEXT;
}

function byScoreDescending<T extends { score: number }>(hits: T[]): T[] {
  // Array.prototype.sort is stable, so equal scores keep catalogue order.
  return hits.sort((a, b) => b.score - a.score);
}

/**
 * Search the catalogue: products (name, description, category name) and
 * categories (name, description, blurb). An empty/whitespace query returns no
 * hits — callers render their empty/initial state instead.
 */
export function searchCatalog<
  TProduct extends SearchableProduct,
  TCategory extends SearchableCategory<TProduct>,
>(
  categories: TCategory[],
  rawQuery: string
): SearchResults<TProduct, TCategory> {
  const raw = cleanQuery(rawQuery);
  const query = normalizeQuery(rawQuery);
  const tokens = query ? query.split(" ") : [];
  const products: ProductSearchHit<TProduct>[] = [];
  const categoryHits: CategorySearchHit<TCategory>[] = [];
  if (tokens.length === 0) {
    return {
      rawQuery: raw,
      query: "",
      tokens,
      products,
      categories: [],
      total: 0,
    };
  }

  for (const category of categories) {
    const categoryScore = scoreCandidate(
      query,
      tokens,
      category.name,
      joinParts([category.description, category.blurb])
    );
    if (categoryScore != null) {
      categoryHits.push({
        category,
        href: `/print-products/${category.slug}`,
        score: categoryScore,
      });
    }
    for (const product of category.products) {
      const productScore = scoreCandidate(
        query,
        tokens,
        product.name,
        joinParts([product.description, category.name])
      );
      if (productScore == null) continue;
      products.push({
        product,
        category: {
          slug: category.slug,
          name: category.name,
          image: category.image ?? null,
        },
        href: `/print-products/${category.slug}/${product.slug}`,
        score: productScore,
      });
    }
  }

  byScoreDescending(products);
  byScoreDescending(categoryHits);
  return {
    rawQuery: raw,
    query,
    tokens,
    products,
    categories: categoryHits,
    total: products.length + categoryHits.length,
  };
}

/**
 * Rows for the header typeahead: matched products first, then categories,
 * capped at `limit` rows. The "See all results" row is added by the component.
 */
export function typeaheadRows<
  TProduct extends SearchableProduct,
  TCategory extends SearchableCategory<TProduct>,
>(
  results: SearchResults<TProduct, TCategory>,
  limit: number = TYPEAHEAD_LIMIT
): TypeaheadRow<TProduct, TCategory>[] {
  const rows: TypeaheadRow<TProduct, TCategory>[] = results.products
    .slice(0, limit)
    .map((hit) => ({ kind: "product", hit }));
  const remaining = limit - rows.length;
  if (remaining > 0) {
    for (const hit of results.categories.slice(0, remaining)) {
      rows.push({ kind: "category", hit });
    }
  }
  return rows;
}

/** `/search?q=…` href for a query (empty query links to bare `/search`). */
export function searchResultsHref(rawQuery: string): string {
  const clean = cleanQuery(rawQuery);
  return clean ? `/search?q=${encodeURIComponent(clean)}` : "/search";
}
