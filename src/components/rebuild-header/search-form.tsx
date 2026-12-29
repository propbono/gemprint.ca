import { MAX_QUERY_LENGTH, type SearchableCategory } from "@/lib/search";
import { cn } from "@/utils/cn";
import { Suspense } from "react";
import { LuSearch } from "react-icons/lu";
import { SearchCombobox } from "./search-combobox";

/**
 * Header search pill (md+): an accessible combobox that submits to
 * `/search?q=…`, autocompletes products and categories from the catalogue
 * already serialised into the header props, and echoes the `q` URL param.
 *
 * Wrapped in `<Suspense>` because the combobox reads `useSearchParams()` while
 * the header is rendered from the layout. The fallback is a plain GET form so
 * search still works before hydration (and with JS disabled).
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
    <Suspense
      fallback={
        <SearchFormFallback
          className={className}
          inputClassName={inputClassName}
        />
      }
    >
      <SearchCombobox
        categories={categories}
        variant="pill"
        id="header-search"
        className={className}
        inputClassName={inputClassName}
      />
    </Suspense>
  );
}

/** Static pill used while the combobox suspends and as the no-JS fallback. */
export function SearchFormFallback({
  className,
  inputClassName,
}: {
  className?: string;
  inputClassName?: string;
}) {
  return (
    <form
      action="/search"
      method="get"
      // biome-ignore lint/a11y/useSemanticElements: React 19 warns on the <search> element (unrecognized tag); role="search" gives the same landmark.
      role="search"
      className={cn("relative mx-auto w-full max-w-xl flex-1", className)}
    >
      <LuSearch
        className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden="true"
      />
      <input
        type="search"
        name="q"
        placeholder="Search business cards, flyers, signs…"
        aria-label="Search products"
        maxLength={MAX_QUERY_LENGTH}
        autoComplete="off"
        className={cn(
          "h-10 w-full rounded-full border-transparent bg-muted pl-10 pr-4 text-sm shadow-none outline-none placeholder:text-muted-foreground focus-visible:ring-1 focus-visible:ring-ring",
          inputClassName
        )}
      />
    </form>
  );
}
