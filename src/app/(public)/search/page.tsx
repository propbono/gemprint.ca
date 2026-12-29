import { SearchResultsView } from "@/components/search/search-results-view";
import { firstQueryValue } from "@/lib/query-params";
import {
  capQuery,
  searchCatalog,
  toSearchIndex,
  truncateQuery,
} from "@/lib/search";
import { getStorefrontCatalog } from "@/lib/storefront-catalog";
import type { Metadata } from "next";

/**
 * Dedicated search results page (Option B). Always `noindex, follow` — a
 * search-results URL is not a landing page — with canonical `/search`, and it
 * is deliberately not listed in the sitemap. `/print-products?q=…` redirects
 * here so old search links keep working.
 *
 * Matching runs on the server against a slim search index (`toSearchIndex`),
 * so the RSC payload carries only the matched hits + the searchable fields —
 * never the full catalogue with its price option groups.
 */
type SearchPageSearchParams = Promise<{ q?: string | string[] }>;

function titleFor(query: string): string {
  if (!query) return "Search | Gemprint Toronto";
  return `Search results for “${truncateQuery(query)}” | Gemprint Toronto`;
}

export async function generateMetadata({
  searchParams,
}: {
  searchParams: SearchPageSearchParams;
}): Promise<Metadata> {
  const params = await searchParams;
  const query = capQuery(firstQueryValue(params.q));
  const title = titleFor(query);
  const description = query
    ? `Gemprint products matching “${truncateQuery(query)}” — business cards, flyers, signs and more, printed in Toronto.`
    : "Search Gemprint print products — business cards, flyers, postcards, brochures, signs and more.";

  return {
    title: { absolute: title },
    description,
    alternates: { canonical: "/search" },
    robots: { index: false, follow: true },
  };
}

export default async function SearchPage({
  searchParams,
}: {
  searchParams: SearchPageSearchParams;
}) {
  const params = await searchParams;
  const query = capQuery(firstQueryValue(params.q));
  const catalog = await getStorefrontCatalog();
  const index = toSearchIndex(catalog);
  const results = searchCatalog(index, query);

  return <SearchResultsView query={query} index={index} results={results} />;
}
