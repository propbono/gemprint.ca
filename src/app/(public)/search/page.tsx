import {
  SearchResultsStream,
  type SearchPageData,
} from "@/components/search/search-results-stream";
import { firstQueryValue } from "@/lib/query-params";
import {
  capQuery,
  searchCatalog,
  toSearchIndex,
  truncateQuery,
} from "@/lib/search";
import { getStorefrontCatalog } from "@/lib/storefront-catalog";
import type { Metadata } from "next";
import { Suspense } from "react";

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

/**
 * The result index comes from the live catalogue (Payload), so it is awaited
 * inside a Suspense boundary: the route stays dynamic by `searchParams` (the
 * query and noindex/canonical metadata are per-query) while the shell streams
 * immediately and the results fill in once the catalogue read resolves.
 */
async function loadSearchPageData(query: string): Promise<SearchPageData> {
  const catalog = await getStorefrontCatalog();
  const index = toSearchIndex(catalog);
  const results = searchCatalog(index, query);
  return { index, results };
}

function SearchPageFallback({ query }: { query: string }) {
  const displayQuery = truncateQuery(query);
  const hasQuery = query.length > 0;
  return (
    <div
      aria-busy="true"
      className="mx-auto flex max-w-5xl flex-col gap-7 px-4 py-8 md:px-6 md:py-10"
    >
      <header className="flex flex-col gap-4">
        <p className="font-mono text-xs font-bold uppercase tracking-[0.16em] text-muted-foreground">
          Search Gemprint
        </p>
        <h1 className="text-balance text-3xl font-bold leading-[1.1] tracking-tight sm:text-4xl">
          {hasQuery ? (
            <>
              Search results for <span title={query}>“{displayQuery}”</span>
            </>
          ) : (
            "Search Gemprint products"
          )}
        </h1>
        <div
          aria-hidden="true"
          className="h-11 w-full rounded-full border bg-muted"
        />
        <p className="text-sm text-muted-foreground">Searching…</p>
      </header>
      <div
        aria-hidden="true"
        className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3"
      >
        {[0, 1, 2].map((index) => (
          <div
            key={index}
            className="flex flex-col overflow-hidden rounded-xl bg-card ring-1 ring-border"
          >
            <div className="aspect-[4/3] bg-muted" />
            <div className="flex flex-col gap-3 p-5">
              <div className="h-3 w-20 rounded bg-muted" />
              <div className="h-5 w-3/4 rounded bg-muted" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export default async function SearchPage({
  searchParams,
}: {
  searchParams: SearchPageSearchParams;
}) {
  const params = await searchParams;
  const query = capQuery(firstQueryValue(params.q));

  const data = loadSearchPageData(query);

  return (
    <Suspense fallback={<SearchPageFallback query={query} />}>
      <SearchResultsStream query={query} data={data} />
    </Suspense>
  );
}
