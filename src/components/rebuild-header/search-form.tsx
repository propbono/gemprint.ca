import type { SearchableCategory } from "@/lib/search";
import { SearchCombobox } from "./search-combobox";

/**
 * Header search pill (md+): an accessible combobox that submits to
 * `/search?q=…`, autocompletes products and categories from the catalogue
 * already serialised into the header props, and echoes the `q` URL param.
 *
 * The combobox keeps its `useSearchParams()` read behind a tiny inner Suspense
 * boundary, so no wrapper Suspense (and no fallback markup swap on hydration)
 * is needed here — the prerendered HTML already contains the combobox's plain
 * GET form, which also serves no-JS visitors.
 */
export function SearchForm({
  categories,
  className,
  inputClassName,
}: {
  categories: SearchableCategory[];
  className?: string;
  inputClassName?: string;
}) {
  return (
    <SearchCombobox
      categories={categories}
      variant="pill"
      id="header-search"
      className={className}
      inputClassName={inputClassName}
    />
  );
}
