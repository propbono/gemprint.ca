"use client";

import { type SearchableCategory, toSearchIndex } from "@/lib/search";
import { type ReactNode, createContext, useContext, useMemo } from "react";

/** Shares one slim search index derived from the serialized header categories. */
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
