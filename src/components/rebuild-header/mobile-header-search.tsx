"use client";

import { Suspense } from "react";
import { useSearchCatalogue } from "./search-catalogue";
import { SearchCombobox } from "./search-combobox";
import { SearchFormFallback } from "./search-form";
import { useIsDesktop } from "./use-is-desktop";

/**
 * Mobile header search row (`md:hidden`): a compact, always-visible search
 * field under the header's main row so phones get search without opening the
 * hamburger drawer. Same combobox + `/search?q=…` destination as the desktop
 * pill; the slim catalogue comes from the shared `SearchCatalogueProvider`.
 * Only mounts the combobox on the mobile breakpoint, so desktop does not
 * hydrate both header search slots.
 */
export function MobileHeaderSearch() {
  const categories = useSearchCatalogue();
  const isDesktop = useIsDesktop();

  return (
    <div className="border-t px-4 py-2.5 md:hidden">
      {isDesktop === false ? (
        <Suspense
          fallback={
            <SearchFormFallback
              className="mx-0 max-w-none"
              inputClassName="h-10"
            />
          }
        >
          <SearchCombobox
            categories={categories}
            variant="mobile"
            id="mobile-header-search"
            label="Search products"
          />
        </Suspense>
      ) : (
        <SearchFormFallback className="mx-0 max-w-none" inputClassName="h-10" />
      )}
    </div>
  );
}
