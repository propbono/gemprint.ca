import { SearchResultsView } from "@/components/search/search-results-view";
import { firstQueryValue } from "@/lib/query-params";
import { capQuery, truncateQuery } from "@/lib/search";
import { getStorefrontCatalog } from "@/lib/storefront-catalog";
import type { Metadata } from "next";
import { unstable_noStore } from "next/cache";

/**
 * Dedicated search results page (Option B). Always `noindex, follow` — a
 * search-results URL is not a landing page — with canonical `/search`, and it
 * is deliberately not listed in the sitemap. `/print-products?q=…` redirects
 * here so old search links keep working.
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
  unstable_noStore();
  const params = await searchParams;
  const query = capQuery(firstQueryValue(params.q));
  const catalog = await getStorefrontCatalog();

  return <SearchResultsView query={query} catalog={catalog} />;
}
