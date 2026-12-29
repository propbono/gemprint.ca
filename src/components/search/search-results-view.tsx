"use client";

import { SearchCombobox } from "@/components/rebuild-header/search-combobox";
import { formatCount, fromPriceLabel } from "@/lib/catalog-display";
import { responsiveImage } from "@/lib/responsive-image";
import {
  type CategorySearchHit,
  type ProductSearchHit,
  type SearchResults,
  type SearchableCategory,
  capQuery,
  truncateQuery,
} from "@/lib/search";
import { cn } from "@/utils/cn";
import Link from "next/link";
import { useState } from "react";
import { LuArrowRight, LuArrowUpRight } from "react-icons/lu";

/**
 * Dedicated `/search` results page (Option B): no marketing hero — a large
 * prefilled, focused search field, the h1 echoing the query, an
 * `aria-live` result count, filter tabs (All · Products · Categories) and the
 * matching product + category cards all sit on the first screen. Empty results
 * show a clear state with every category as a suggestion plus a browse-all
 * link. Rendered inside the `(public)` group, so site header/nav are unchanged.
 *
 * Results are computed on the server (`search/page.tsx`) from the slim search
 * index; this component only renders them (plus the header-style combobox fed
 * by that same index). The first row of cards is above the fold, so its images
 * load eagerly — the first one at high priority — instead of lazy-loading the
 * route's LCP image.
 */
export type SearchTab = "all" | "products" | "categories";

const TABS: { id: SearchTab; label: string }[] = [
  { id: "all", label: "All" },
  { id: "products", label: "Products" },
  { id: "categories", label: "Categories" },
];

/** Number of result cards in the first grid row (eager image loading). */
const ABOVE_THE_FOLD_CARDS = 3;

function plural(count: number, singular: string, pluralForm: string): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

function summaryText(args: {
  query: string;
  displayQuery: string;
  total: number;
  products: number;
  categories: number;
}): string {
  const { query, displayQuery, total, products, categories } = args;
  if (!query)
    return "Type a product, format or finish to search the catalogue.";
  if (total === 0) return `No results for “${displayQuery}”.`;
  return `${plural(total, "result", "results")} for “${displayQuery}” — ${plural(products, "product", "products")}, ${plural(categories, "category", "categories")}`;
}

function ResultTabs({
  tab,
  onTabChange,
  total,
  products,
  categories,
}: {
  tab: SearchTab;
  onTabChange: (tab: SearchTab) => void;
  total: number;
  products: number;
  categories: number;
}) {
  const counts: Record<SearchTab, number> = {
    all: total,
    products,
    categories,
  };
  return (
    <fieldset className="m-0 flex flex-wrap items-center gap-2 border-0 p-0">
      <legend className="sr-only">Filter results</legend>
      {TABS.map(({ id, label }) => (
        <button
          key={id}
          type="button"
          aria-pressed={tab === id}
          onClick={() => onTabChange(id)}
          className={cn(
            "inline-flex h-9 items-center gap-2 rounded-full border px-3.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
            tab === id
              ? "border-foreground bg-foreground text-background"
              : "bg-background hover:bg-muted"
          )}
        >
          {label}
          <span className="font-mono text-xs opacity-70">{counts[id]}</span>
        </button>
      ))}
    </fieldset>
  );
}

function SearchProductCard({
  hit,
  index,
}: {
  hit: ProductSearchHit;
  index: number;
}) {
  const { product, category, href } = hit;
  const image = product.image ?? category.image;
  const aboveTheFold = index < ABOVE_THE_FOLD_CARDS;
  return (
    <Link
      href={href}
      prefetch={false}
      className="group flex h-full flex-col overflow-hidden rounded-xl bg-card ring-1 ring-border transition-shadow hover:shadow-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
    >
      <div className="relative aspect-[4/3] overflow-hidden bg-muted">
        {image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={image}
            srcSet={responsiveImage(image).srcSet}
            sizes="(min-width: 1024px) 340px, (min-width: 640px) 45vw, 100vw"
            alt={`${product.name} printed by Gemprint`}
            width={1152}
            height={864}
            loading={aboveTheFold ? undefined : "lazy"}
            fetchPriority={index === 0 ? "high" : undefined}
            decoding="async"
            className="absolute inset-0 h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.04]"
          />
        ) : null}
        <span className="absolute bottom-3 right-3 rounded-full bg-background/95 px-3 py-1 font-mono text-xs font-bold">
          {fromPriceLabel(product.fromPrice)}
        </span>
      </div>
      <div className="flex flex-1 flex-col gap-2 p-5">
        <p className="font-mono text-[11px] font-bold uppercase tracking-[0.16em] text-muted-foreground">
          {category.name}
        </p>
        <h3 className="text-lg font-bold leading-snug">{product.name}</h3>
        <span className="mt-auto flex items-center gap-2 pt-2 text-sm font-medium underline decoration-primary decoration-2 underline-offset-4">
          Configure and price{" "}
          <LuArrowRight
            className="size-4 transition-transform group-hover:translate-x-1"
            aria-hidden="true"
          />
        </span>
      </div>
    </Link>
  );
}

function ProductResults({ hits }: { hits: ProductSearchHit[] }) {
  return (
    <section
      aria-labelledby="search-products-heading"
      className="flex flex-col gap-4"
    >
      <h2
        id="search-products-heading"
        className="text-xl font-bold tracking-tight"
      >
        Products
      </h2>
      {hits.length === 0 ? (
        <p className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
          No products match this search. Try the Categories tab for a related
          format.
        </p>
      ) : (
        <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {hits.map((hit, index) => (
            <li key={hit.href}>
              <SearchProductCard hit={hit} index={index} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function CategoryResults({
  hits,
  prioritiseFirst,
}: {
  hits: CategorySearchHit[];
  /** When no product cards precede the categories, the first card is the LCP. */
  prioritiseFirst: boolean;
}) {
  return (
    <section
      aria-labelledby="search-categories-heading"
      className="flex flex-col gap-4"
    >
      <h2
        id="search-categories-heading"
        className="text-xl font-bold tracking-tight"
      >
        Categories
      </h2>
      {hits.length === 0 ? (
        <p className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
          No categories match this search. Try the Products tab for individual
          formats.
        </p>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {hits.map(({ category, href }, index) => {
            const aboveTheFold = index < ABOVE_THE_FOLD_CARDS;
            return (
              <li key={category.slug}>
                <Link
                  href={href}
                  prefetch={false}
                  className="group flex h-full flex-col overflow-hidden rounded-xl bg-card ring-1 ring-border transition-shadow hover:shadow-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
                >
                  <div className="relative aspect-[4/3] overflow-hidden bg-background">
                    {category.image ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={category.image}
                        srcSet={responsiveImage(category.image).srcSet}
                        sizes="(min-width: 1024px) 340px, (min-width: 640px) 45vw, 100vw"
                        alt={`${category.name} print examples`}
                        width={1152}
                        height={864}
                        loading={aboveTheFold ? undefined : "lazy"}
                        fetchPriority={
                          prioritiseFirst && index === 0 ? "high" : undefined
                        }
                        decoding="async"
                        className="absolute inset-0 h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.04]"
                      />
                    ) : null}
                  </div>
                  <div className="flex flex-1 flex-col gap-3 p-5">
                    <div className="flex items-start justify-between gap-4">
                      <div className="flex flex-col gap-1">
                        <h3 className="text-lg font-bold leading-snug">
                          {category.name}
                        </h3>
                        <p className="text-sm text-muted-foreground">
                          {formatCount(category.products.length)} to explore
                        </p>
                      </div>
                      <LuArrowUpRight
                        className="mt-1 size-5 shrink-0 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5"
                        aria-hidden="true"
                      />
                    </div>
                    <span className="mt-auto flex items-center gap-2 pt-2 text-sm font-medium underline decoration-primary decoration-2 underline-offset-4">
                      View {category.name.toLowerCase()}{" "}
                      <LuArrowRight
                        className="size-4 transition-transform group-hover:translate-x-1"
                        aria-hidden="true"
                      />
                    </span>
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function EmptySearchState({
  categories,
  displayQuery,
  hasQuery,
}: {
  categories: SearchableCategory[];
  displayQuery: string;
  hasQuery: boolean;
}) {
  return (
    <section
      aria-labelledby="search-empty-heading"
      className="flex flex-col gap-4 rounded-xl border bg-card p-6"
    >
      <h2 id="search-empty-heading" className="text-lg font-bold">
        {hasQuery ? (
          <>No products match “{displayQuery}”</>
        ) : (
          "Start typing to search"
        )}
      </h2>
      <p className="text-sm text-muted-foreground">
        {hasQuery
          ? "Try a broader term, or browse a category:"
          : "Search business cards, flyers, signs and more — or browse a category:"}
      </p>
      <ul className="flex flex-wrap gap-2">
        {categories.map((category) => (
          <li key={category.slug}>
            <Link
              href={`/print-products/${category.slug}`}
              className="inline-flex rounded-full border px-3.5 py-1.5 text-sm font-medium hover:bg-muted"
            >
              {category.name}
            </Link>
          </li>
        ))}
      </ul>
      <Link
        href="/print-products"
        className="inline-flex items-center gap-2 self-start text-sm font-medium underline decoration-primary decoration-2 underline-offset-4"
      >
        Browse all products
        <LuArrowRight className="size-4" aria-hidden="true" />
      </Link>
    </section>
  );
}

export function SearchResultsView({
  query,
  results,
  index,
}: {
  /** Trimmed, original-case query (safe to echo). */
  query: string;
  /** Server-computed matches for `query`. */
  results: SearchResults;
  /** Slim searchable catalogue for the typeahead + empty-state suggestions. */
  index: SearchableCategory[];
}) {
  const echoQuery = capQuery(query);
  const [tabState, setTabState] = useState<{
    query: string;
    tab: SearchTab;
  }>({ query: echoQuery, tab: "all" });
  if (tabState.query !== echoQuery) {
    setTabState({ query: echoQuery, tab: "all" });
  }
  const tab = tabState.query === echoQuery ? tabState.tab : "all";
  const setTab = (next: SearchTab) =>
    setTabState({ query: echoQuery, tab: next });
  const displayQuery = truncateQuery(echoQuery);
  const hasQuery = echoQuery.length > 0;
  const summary = summaryText({
    query: echoQuery,
    displayQuery,
    total: results.total,
    products: results.products.length,
    categories: results.categories.length,
  });

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-7 px-4 py-8 md:px-6 md:py-10">
      <header className="flex flex-col gap-4">
        <p className="font-mono text-xs font-bold uppercase tracking-[0.16em] text-muted-foreground">
          Search Gemprint
        </p>
        <h1 className="text-balance text-3xl font-bold leading-[1.1] tracking-tight sm:text-4xl">
          {hasQuery ? (
            <>
              Search results for <span title={echoQuery}>“{displayQuery}”</span>
            </>
          ) : (
            "Search Gemprint products"
          )}
        </h1>
        <SearchCombobox
          categories={index}
          variant="page"
          id="search-page-field"
          initialQuery={echoQuery}
          focusOnMount
          label="Search products"
        />
        <output
          aria-live="polite"
          className="block text-sm text-muted-foreground"
        >
          {summary}
        </output>
        {results.total > 0 ? (
          <ResultTabs
            tab={tab}
            onTabChange={setTab}
            total={results.total}
            products={results.products.length}
            categories={results.categories.length}
          />
        ) : null}
      </header>
      {results.total === 0 ? (
        <EmptySearchState
          categories={index}
          displayQuery={displayQuery}
          hasQuery={hasQuery}
        />
      ) : (
        <>
          {tab !== "categories" ? (
            <ProductResults hits={results.products} />
          ) : null}
          {tab !== "products" ? (
            <CategoryResults
              hits={results.categories}
              prioritiseFirst={results.products.length === 0}
            />
          ) : null}
        </>
      )}
    </div>
  );
}
