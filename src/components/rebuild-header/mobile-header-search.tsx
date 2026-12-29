import type { SearchableCategory } from "@/lib/search";
import { Suspense } from "react";
import { SearchCombobox } from "./search-combobox";
import { SearchFormFallback } from "./search-form";

/**
 * Mobile header search row (`md:hidden`): a compact, always-visible search
 * field under the header's main row so phones get search without opening the
 * hamburger drawer. Same combobox + `/search?q=…` destination as the desktop
 * pill; the drawer keeps its own search too.
 */
export function MobileHeaderSearch({
  categories,
}: {
  categories: SearchableCategory[];
}) {
  return (
    <div className="border-t px-4 py-2.5 md:hidden">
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
    </div>
  );
}
