"use client";

import { use } from "react";
import type { SearchResults, SearchableCategory } from "@/lib/search";
import { SearchResultsView } from "./search-results-view";

export type SearchPageData = {
  index: SearchableCategory[];
  results: SearchResults;
};

/**
 * Client boundary that unwraps the streamed search index/result promise for
 * the results view. `/search` stays dynamic by query, but the catalogue read
 * runs behind a Suspense boundary so the page shell can stream first.
 */
export function SearchResultsStream({
  query,
  data,
}: {
  query: string;
  data: Promise<SearchPageData>;
}) {
  const { index, results } = use(data);
  return <SearchResultsView query={query} index={index} results={results} />;
}
