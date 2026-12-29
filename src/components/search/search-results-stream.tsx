"use client";

import { use } from "react";
import type { SearchResults, SearchableCategory } from "@/lib/search";
import { SearchResultsView } from "./search-results-view";

export type SearchPageData = {
  index: SearchableCategory[];
  results: SearchResults;
};

/** Unwraps the streamed search data promise for the results view. */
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
