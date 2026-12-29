"use client";

import { StorefrontLink } from "@/components/storefront-link";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { usePrefetch } from "@/hooks/use-prefetch";
import {
  FUNNEL_EVENTS,
  type SearchSelectResultType,
  buildSearchSelectProps,
} from "@/lib/analytics";
import { captureEvent } from "@/lib/capture";
import { formatCount, fromPriceLabel } from "@/lib/catalog-display";
import { responsiveImage } from "@/lib/responsive-image";
import {
  MAX_QUERY_LENGTH,
  type SearchableCategory,
  type SearchableProduct,
  TYPEAHEAD_LIMIT,
  type TypeaheadRow,
  capQuery,
  searchCatalog,
  searchResultsHref,
  truncateQuery,
  typeaheadRows,
} from "@/lib/search";
import { cn } from "@/utils/cn";
import { useRouter, useSearchParams } from "next/navigation";
import {
  type FocusEvent,
  type FormEvent,
  type KeyboardEvent,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { LuArrowRight, LuSearch } from "react-icons/lu";

/**
 * Accessible search combobox (WAI-ARIA combobox/listbox) used by the header
 * pill, the mobile header row, the mobile drawer and the `/search` page.
 *
 * - Typing opens a dropdown of matched products (thumbnail, name,
 *   "Category · from $X", straight to the product page) then categories, capped
 *   at `TYPEAHEAD_LIMIT` rows, plus a "See all results for “…”" footer row that
 *   links to `/search?q=…`.
 * - Keyboard: ArrowUp/ArrowDown move the active row, Enter opens it (or, with
 *   no active row, submits to `/search?q=…`), Escape closes the dropdown.
 * - The field echoes the `q` URL param so a search survives navigation, and it
 *   matches the catalogue passed in (the header's shared slim search index or
 *   the `/search` page index).
 */
export type SearchComboboxProps<
  TProduct extends SearchableProduct,
  TCategory extends SearchableCategory<TProduct>,
> = {
  categories: TCategory[];
  variant?: "pill" | "mobile" | "drawer" | "page";
  className?: string;
  inputClassName?: string;
  id?: string;
  /** Overrides the query echoed from the URL (the `/search` page passes its own). */
  initialQuery?: string;
  /**
   * Focus the field on mount on fine-pointer devices (the `/search` page's main
   * field); coarse pointers skip it so mobile does not open the soft keyboard.
   */
  focusOnMount?: boolean;
  label?: string;
  placeholder?: string;
  /** Called after a row/submit navigates (closes the mobile drawer). */
  onNavigate?: () => void;
  /** Escape while the dropdown is already closed (closes host panels). */
  onEscape?: () => void;
};

const CONTAINER_CLASS: Record<string, string> = {
  pill: "relative mx-auto w-full max-w-xl flex-1",
  mobile: "relative w-full",
  drawer: "relative w-full",
  page: "relative w-full",
};

const INPUT_CLASS: Record<string, string> = {
  pill: "h-10 w-full rounded-full border-transparent bg-muted pl-10 pr-4 text-sm shadow-none outline-none placeholder:text-muted-foreground focus-visible:ring-1 focus-visible:ring-ring",
  mobile:
    "h-10 w-full rounded-full border-transparent bg-muted pl-10 pr-4 text-sm shadow-none outline-none placeholder:text-muted-foreground focus-visible:ring-1 focus-visible:ring-ring",
  drawer:
    "h-11 w-full rounded-lg border bg-muted pl-9 pr-3 text-base outline-none focus-visible:ring-1 focus-visible:ring-ring",
  page: "h-12 w-full rounded-full border bg-muted pl-11 pr-4 text-base outline-none placeholder:text-muted-foreground focus-visible:ring-1 focus-visible:ring-ring",
};

const ICON_CLASS: Record<string, string> = {
  pill: "pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground",
  mobile:
    "pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground",
  drawer:
    "pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground",
  page: "pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-muted-foreground",
};

const FOOTER_ROW_CLASS =
  "flex items-center justify-between gap-3 rounded-lg px-3 py-2 text-sm font-medium text-foreground underline decoration-primary decoration-2 underline-offset-4";

/** Quiet period before the typeahead warms its top result route. */
export const SEARCH_DEBOUNCE_MS = 150;

function rowHref<
  TProduct extends SearchableProduct,
  TCategory extends SearchableCategory<TProduct>,
>(row: TypeaheadRow<TProduct, TCategory>): string {
  return row.hit.href;
}

function selectionFor<
  TProduct extends SearchableProduct,
  TCategory extends SearchableCategory<TProduct>,
>(args: {
  rows: TypeaheadRow<TProduct, TCategory>[];
  index: number;
  seeAllHref: string;
}): {
  href: string;
  resultType: SearchSelectResultType;
  resultSlug: string | null;
} {
  const { rows, index, seeAllHref } = args;
  const row = rows[index];
  if (!row || index >= rows.length) {
    return { href: seeAllHref, resultType: "see_all", resultSlug: null };
  }
  if (row.kind === "product") {
    return {
      href: rowHref(row),
      resultType: "product",
      resultSlug: row.hit.product.slug,
    };
  }
  return {
    href: rowHref(row),
    resultType: "category",
    resultSlug: row.hit.category.slug,
  };
}

function nextActiveIndex(
  current: number,
  delta: number,
  count: number
): number {
  const next = current + delta;
  if (next < 0) return count - 1;
  if (next >= count) return 0;
  return next;
}

function optionDomId(listboxId: string, index: number): string {
  return `${listboxId}-option-${index}`;
}

function resolveActiveIndex(
  open: boolean,
  index: number,
  count: number
): number {
  return open && index >= 0 && index < count ? index : -1;
}

type DropdownProps<
  TProduct extends SearchableProduct,
  TCategory extends SearchableCategory<TProduct>,
> = {
  listboxId: string;
  rows: TypeaheadRow<TProduct, TCategory>[];
  seeAllHref: string;
  activeIndex: number;
  trimmed: string;
  inline: boolean;
  onActive: (index: number) => void;
  onChoose: (index: number, modified?: boolean) => void;
};

function SearchDropdown<
  TProduct extends SearchableProduct,
  TCategory extends SearchableCategory<TProduct>,
>({
  listboxId,
  rows,
  seeAllHref,
  activeIndex,
  trimmed,
  inline,
  onActive,
  onChoose,
}: DropdownProps<TProduct, TCategory>) {
  const shortQuery = truncateQuery(trimmed, 40);
  const seeAllIndex = rows.length;
  return (
    <div
      className={cn(
        "z-50 overflow-hidden rounded-xl bg-popover text-popover-foreground shadow-lg ring-1 ring-foreground/10",
        inline ? "mt-2" : "absolute inset-x-0 top-full mt-2"
      )}
    >
      {rows.length === 0 ? (
        <output className="block px-4 pt-3 text-sm text-muted-foreground">
          No products match “{shortQuery}”.
        </output>
      ) : null}
      <div
        id={listboxId}
        // biome-ignore lint/a11y/useSemanticElements: WAI-ARIA combobox/listbox pattern — a native <select> cannot render thumbnails, links or the see-all row.
        role="listbox"
        tabIndex={-1}
        aria-label="Search suggestions"
        className="flex flex-col p-1"
      >
        {rows.map((row, index) => (
          <div key={rowHref(row)}>
            <StorefrontLink
              id={optionDomId(listboxId, index)}
              // biome-ignore lint/a11y/useSemanticElements: each combobox option is an anchor so rows keep real product hrefs.
              role="option"
              aria-selected={index === activeIndex}
              href={rowHref(row)}
              onMouseEnter={() => onActive(index)}
              onClick={(event) => {
                const modified =
                  event.metaKey ||
                  event.ctrlKey ||
                  event.shiftKey ||
                  event.altKey;
                if (!modified) event.preventDefault();
                onChoose(index, modified);
              }}
              className={cn(
                "flex items-center gap-3 rounded-lg p-2",
                index === activeIndex ? "bg-muted" : "hover:bg-muted"
              )}
            >
              {row.kind === "product" ? (
                <ProductOption row={row} />
              ) : (
                <CategoryOption row={row} />
              )}
            </StorefrontLink>
          </div>
        ))}
        <div>
          <StorefrontLink
            id={optionDomId(listboxId, seeAllIndex)}
            // biome-ignore lint/a11y/useSemanticElements: the see-all combobox option is an anchor to `/search?q=…`.
            role="option"
            aria-selected={seeAllIndex === activeIndex}
            href={seeAllHref}
            onMouseEnter={() => onActive(seeAllIndex)}
            onClick={(event) => {
              const modified =
                event.metaKey ||
                event.ctrlKey ||
                event.shiftKey ||
                event.altKey;
              if (!modified) event.preventDefault();
              onChoose(seeAllIndex, modified);
            }}
            className={cn(
              FOOTER_ROW_CLASS,
              seeAllIndex === activeIndex ? "bg-muted" : "hover:bg-muted"
            )}
          >
            <span className="min-w-0 truncate">
              See all results for “{shortQuery}”
            </span>
            <LuArrowRight className="size-4 shrink-0" aria-hidden="true" />
          </StorefrontLink>
        </div>
      </div>
    </div>
  );
}

function ProductOption({ row }: { row: TypeaheadRow }) {
  if (row.kind !== "product") return null;
  const { product, category } = row.hit;
  const image = product.image ?? category.image;
  return (
    <>
      <span className="relative size-10 shrink-0 overflow-hidden rounded-md bg-muted">
        {image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={image}
            srcSet={responsiveImage(image).srcSet}
            sizes="40px"
            alt=""
            width={40}
            height={40}
            decoding="async"
            className="absolute inset-0 size-full object-cover"
          />
        ) : null}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-sm font-medium">{product.name}</span>
        <span className="truncate text-xs text-muted-foreground">
          {category.name} · {fromPriceLabel(product.fromPrice)}
        </span>
      </span>
    </>
  );
}

function CategoryOption({ row }: { row: TypeaheadRow }) {
  if (row.kind !== "category") return null;
  const { category } = row.hit;
  const count = category.products.length;
  return (
    <>
      <span className="relative size-10 shrink-0 overflow-hidden rounded-md bg-muted">
        {category.image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={category.image}
            srcSet={responsiveImage(category.image).srcSet}
            sizes="40px"
            alt=""
            width={40}
            height={40}
            decoding="async"
            className="absolute inset-0 size-full object-cover"
          />
        ) : null}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-sm font-medium">{category.name}</span>
        <span className="truncate text-xs text-muted-foreground">
          {category.blurb ?? formatCount(count)}
        </span>
      </span>
    </>
  );
}

/**
 * Echoes the `q` URL param into the field. Kept as the single `useSearchParams()`
 * reader behind its own tiny Suspense boundary so the combobox markup itself
 * never suspends: cached pages prerender the real combobox (a working GET form
 * without JS) instead of a fallback that swaps after hydration.
 */
function UrlQueryEcho({ onQuery }: { onQuery: (query: string) => void }) {
  const searchParams = useSearchParams();
  const query = capQuery(searchParams?.get("q") ?? "");
  useEffect(() => {
    onQuery(query);
  }, [query, onQuery]);
  return null;
}

export function SearchCombobox<
  TProduct extends SearchableProduct,
  TCategory extends SearchableCategory<TProduct>,
>({
  categories,
  variant = "pill",
  className,
  inputClassName,
  id,
  initialQuery,
  focusOnMount = false,
  label = "Search products",
  placeholder = "Search business cards, flyers, signs…",
  onNavigate,
  onEscape,
}: SearchComboboxProps<TProduct, TCategory>) {
  const router = useRouter();
  const reactId = useId();
  const [urlQuery, setUrlQuery] = useState("");
  const echoedQuery = capQuery(initialQuery ?? urlQuery);
  const handleUrlQuery = useCallback((query: string) => setUrlQuery(query), []);
  const baseId = id ?? `search-${reactId.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const listboxId = `${baseId}-listbox`;
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(echoedQuery);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const settledValue = useDebouncedValue(value, SEARCH_DEBOUNCE_MS);
  const querySettled = settledValue === value;

  // Echo the URL query into the field (changes on client-side navigation).
  useEffect(() => {
    setValue(echoedQuery);
  }, [echoedQuery]);

  // A new query invalidates the previous row selection so keyboard nav starts
  // from a clean slate for the new result list.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset the active row whenever the query changes.
  useEffect(() => {
    setActiveIndex(-1);
  }, [value]);

  useEffect(() => {
    if (!focusOnMount) return;
    const input = inputRef.current;
    if (!input) return;
    // Skip coarse pointers (mobile soft keyboard); preventScroll avoids jumping.
    const finePointer =
      typeof window.matchMedia !== "function" ||
      window.matchMedia("(pointer: fine)").matches;
    if (!finePointer) return;
    input.focus({ preventScroll: true });
  }, [focusOnMount]);

  const results = useMemo(
    () => searchCatalog(categories, value),
    [categories, value]
  );
  const rows = useMemo(
    () => typeaheadRows(results, TYPEAHEAD_LIMIT),
    [results]
  );
  const trimmed = value.trim();
  const seeAllHref = useMemo(() => searchResultsHref(value), [value]);
  const dropdownOpen = open && trimmed.length > 0;

  // Matches render live from the local catalogue; only the network warm-up is
  // debounced. A keystroke before the pause clears the pending timer, so rapid
  // typing fires at most one prefetch after the quiet period. Once dispatched,
  // Next's fire-and-forget `router.prefetch` runs to completion. Rows stay
  // `prefetch={false}` so keystrokes never trigger per-link prefetches.
  const topResultHref =
    querySettled && dropdownOpen && rows.length > 0 ? rowHref(rows[0]) : null;
  usePrefetch(topResultHref, (href) => {
    router.prefetch?.(href);
  });

  const optionCount = rows.length + 1;
  const activeOption = resolveActiveIndex(
    dropdownOpen,
    activeIndex,
    optionCount
  );
  const activeId =
    activeOption >= 0 ? optionDomId(listboxId, activeOption) : undefined;

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent) {
      if (rootRef.current?.contains(event.target as Node)) return;
      setOpen(false);
      setActiveIndex(-1);
    }
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [open]);

  function choose(index: number, modified = false) {
    const { href, resultType, resultSlug } = selectionFor({
      rows,
      index,
      seeAllHref,
    });
    captureEvent(
      FUNNEL_EVENTS.searchSelect,
      buildSearchSelectProps({
        queryLength: trimmed.length,
        resultType,
        resultSlug,
      })
    );
    setOpen(false);
    setActiveIndex(-1);
    if (modified) return;
    onNavigate?.();
    router.push(href);
  }

  function handleBlur(event: FocusEvent<HTMLDivElement>) {
    if (!open) return;
    const next = event.relatedTarget as Node | null;
    if (next && rootRef.current?.contains(next)) return;
    setOpen(false);
    setActiveIndex(-1);
  }

  function handleRootKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Escape") return;
    if (dropdownOpen) {
      event.preventDefault();
      setOpen(false);
      setActiveIndex(-1);
      return;
    }
    if (event.target === inputRef.current) onEscape?.();
  }

  function onEnterKey(event: KeyboardEvent<HTMLInputElement>) {
    if (!dropdownOpen || activeOption < 0) return;
    event.preventDefault();
    choose(activeOption);
  }

  function onArrowKey(event: KeyboardEvent<HTMLInputElement>) {
    if (!trimmed) return;
    event.preventDefault();
    const delta = event.key === "ArrowDown" ? 1 : -1;
    if (!open) {
      setOpen(true);
      setActiveIndex(delta === 1 ? 0 : optionCount - 1);
      return;
    }
    setActiveIndex((current) => nextActiveIndex(current, delta, optionCount));
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      onEnterKey(event);
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      onArrowKey(event);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const href = searchResultsHref(value);
    setOpen(false);
    setActiveIndex(-1);
    onNavigate?.();
    router.push(href);
  }

  return (
    <div
      ref={rootRef}
      onBlur={handleBlur}
      onKeyDown={handleRootKeyDown}
      className={cn(CONTAINER_CLASS[variant], className)}
      data-search-variant={variant}
    >
      <form
        action="/search"
        method="get"
        onSubmit={handleSubmit}
        className="relative"
        // biome-ignore lint/a11y/useSemanticElements: React 19 warns on the <search> element (unrecognized tag); role="search" gives the same landmark.
        role="search"
      >
        <Suspense fallback={null}>
          <UrlQueryEcho onQuery={handleUrlQuery} />
        </Suspense>
        <LuSearch className={ICON_CLASS[variant]} aria-hidden="true" />
        <input
          ref={inputRef}
          id={baseId}
          type="search"
          name="q"
          value={value}
          onChange={(event) => {
            setValue(event.target.value);
            setOpen(true);
            setActiveIndex(-1);
          }}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          aria-label={label}
          role="combobox"
          aria-expanded={dropdownOpen}
          aria-controls={dropdownOpen ? listboxId : undefined}
          aria-autocomplete="list"
          aria-activedescendant={activeId}
          autoComplete="off"
          maxLength={MAX_QUERY_LENGTH}
          className={cn(INPUT_CLASS[variant], inputClassName)}
        />
      </form>
      {dropdownOpen ? (
        <SearchDropdown
          listboxId={listboxId}
          rows={rows}
          seeAllHref={seeAllHref}
          activeIndex={activeOption}
          trimmed={trimmed}
          inline={variant === "drawer"}
          onActive={setActiveIndex}
          onChoose={choose}
        />
      ) : null}
    </div>
  );
}
