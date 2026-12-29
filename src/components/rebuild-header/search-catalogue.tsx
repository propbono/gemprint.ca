"use client";

import { type SearchableCategory, toSearchIndex } from "@/lib/search";
import { type ReactNode, createContext, useContext, useMemo } from "react";

/**
 * One slim searchable catalogue shared by the header typeahead surfaces
 * (desktop pill, mobile header row, mobile drawer). The provider derives the
 * slim index on the client from the already-serialised header categories so
 * one catalogue crosses the RSC boundary and every search surface hydrates
 * from the same payload.
 */
const SearchCatalogueContext = createContext<SearchableCategory[] | null>(null);

export function SearchCatalogueProvider({
  categories,
  children,
}: {
  categories: SearchableCategory[];
  children: ReactNode;
}) {
  const searchIndex = useMemo(() => toSearchIndex(categories), [categories]);
  return (
    <SearchCatalogueContext.Provider value={searchIndex}>
      {children}
    </SearchCatalogueContext.Provider>
  );
}

export function useSearchCatalogue(): SearchableCategory[] {
  const categories = useContext(SearchCatalogueContext);
  if (!categories) {
    throw new Error(
      "useSearchCatalogue must be used within SearchCatalogueProvider"
    );
  }
  return categories;
}
