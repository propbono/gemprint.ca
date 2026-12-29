import type { SearchableCategory } from "@/lib/search";
import { SearchCombobox } from "./search-combobox";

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
      <SearchCombobox
        categories={categories}
        variant="mobile"
        id="mobile-header-search"
        label="Search products"
      />
    </div>
  );
}
