import { Button } from "@/components/ui/button";
import type { CatalogCategory } from "@/lib/catalog";
import Link from "next/link";
import {
  LuArrowRight,
  LuArrowUpRight,
  LuCheck,
  LuMapPin,
} from "react-icons/lu";

/**
 * Rebuild-kit v3 print products index: hero (eyebrow, H1, description, CTAs,
 * trust line, featured-category image card with a live "from $X") →
 * `#browse-categories` grid of every live catalogue category (4:3 kit photo,
 * "Popular" badge on the first, real format count, "View {category}" link) →
 * "A little help choosing?" band.
 *
 * Every category, count and price comes from the live catalogue; only the
 * editorial copy and photography come from the kit. When a search query is
 * present (the header's pill search submits `/print-products?q=…`) the grid is
 * filtered server-side and a results line with a clear link is shown.
 */

function formatFromPrice(price: number | null): string {
  return price == null
    ? "Price on request"
    : `from $${price.toLocaleString("en-CA")}`;
}

function formatCount(count: number): string {
  return `${count} ${count === 1 ? "format" : "formats"}`;
}

export type PrintProductsPageProps = {
  categories: CatalogCategory[];
  query: string;
  /** The raw `q` search param (for the "Showing results for …" line). */
  searchTerm?: string;
};

export function PrintProductsPage({
  categories,
  query,
  searchTerm,
}: PrintProductsPageProps) {
  const [featured, ...otherCategories] = categories;
  const popularSlug = categories[0]?.slug ?? null;
  const filtered = query
    ? categories.filter(
        (category) =>
          category.name.toLowerCase().includes(query) ||
          (category.description ?? "").toLowerCase().includes(query) ||
          (category.blurb ?? "").toLowerCase().includes(query)
      )
    : categories;

  return (
    <>
      <section className="mx-auto grid max-w-7xl gap-8 px-4 py-8 md:px-6 md:py-14 lg:grid-cols-[0.9fr_1.1fr] lg:items-center lg:gap-12">
        <div className="flex flex-col items-start gap-5">
          <p className="font-mono text-xs font-bold uppercase tracking-[0.16em] text-muted-foreground">
            Printed in Toronto · shipped across Canada &amp; the US
          </p>
          <h1 className="max-w-2xl text-balance text-4xl font-bold leading-[1.08] tracking-tight sm:text-5xl lg:text-6xl">
            Print that moves your next idea forward.
          </h1>
          <p className="max-w-xl text-pretty text-lg leading-relaxed text-muted-foreground">
            Find the right format for your business, event or big idea. Explore
            popular print, compare options and get a clear price before you
            order.
          </p>
          <div className="flex flex-wrap gap-3">
            <Button asChild className="h-11 gap-2 font-bold">
              <a href="#browse-categories">
                Browse all products{" "}
                <LuArrowRight className="size-4" aria-hidden="true" />
              </a>
            </Button>
            <Button asChild variant="outline" className="h-11">
              <Link href="/about">Meet Gemprint</Link>
            </Button>
          </div>
          <ul
            className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-muted-foreground"
            aria-label="Ordering benefits"
          >
            <li className="flex items-center gap-2">
              <LuCheck className="size-4 text-foreground" aria-hidden="true" />
              Free artwork check
            </li>
            <li className="flex items-center gap-2">
              <LuMapPin className="size-4 text-foreground" aria-hidden="true" />
              Free Toronto pickup
            </li>
          </ul>
        </div>

        {featured ? (
          <Link
            href={`/print-products/${featured.slug}`}
            className="group relative flex min-h-[25rem] overflow-hidden rounded-2xl bg-muted focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring sm:min-h-[30rem]"
          >
            {featured.image ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={featured.image}
                alt={`${featured.name} printed by Gemprint`}
                width={1152}
                height={864}
                fetchPriority="high"
                className="absolute inset-0 h-full w-full object-cover transition-transform duration-700 group-hover:scale-[1.03]"
              />
            ) : null}
            <div className="absolute inset-0 bg-gradient-to-t from-foreground/85 via-foreground/10 to-transparent" />
            <div className="relative mt-auto flex w-full items-end justify-between gap-4 p-5 text-background sm:p-8">
              <span className="flex flex-col gap-2">
                <span className="font-mono text-xs font-bold uppercase tracking-[0.16em] text-background/75">
                  Start with a favourite
                </span>
                <span className="text-2xl font-bold sm:text-3xl">
                  {featured.name}
                </span>
                <span className="text-sm text-background/80">
                  {featured.products.length > 0
                    ? `${formatCount(featured.products.length)} · ${formatFromPrice(featured.fromPrice)}`
                    : formatFromPrice(featured.fromPrice)}
                </span>
              </span>
              <span
                className="flex size-11 shrink-0 items-center justify-center rounded-full bg-background text-foreground transition-transform group-hover:translate-x-1"
                aria-hidden="true"
              >
                <LuArrowUpRight className="size-5" />
              </span>
            </div>
          </Link>
        ) : null}
      </section>

      <section
        id="browse-categories"
        aria-labelledby="categories-heading"
        className="scroll-mt-36 border-y bg-muted"
      >
        <div className="mx-auto flex max-w-7xl flex-col gap-7 px-4 py-12 md:px-6 md:py-16">
          <div className="flex flex-col gap-3">
            <p className="font-mono text-xs font-bold uppercase tracking-[0.16em] text-muted-foreground">
              Find your format
            </p>
            <h2
              id="categories-heading"
              className="text-balance text-3xl font-bold tracking-tight sm:text-4xl"
            >
              Explore print products
            </h2>
            <p className="max-w-2xl leading-relaxed text-muted-foreground">
              From the first handshake to a storefront sign, choose a category
              to see sizes, stocks and popular finishes.
            </p>
          </div>

          {query ? (
            <p className="text-sm text-muted-foreground">
              Showing results for &ldquo;{searchTerm ?? query}&rdquo; —{" "}
              <Link
                href="/print-products"
                className="underline decoration-primary decoration-2 underline-offset-4"
              >
                clear search
              </Link>
            </p>
          ) : null}

          {filtered.length > 0 ? (
            <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {filtered.map((category) => (
                <li key={category.slug}>
                  <Link
                    href={`/print-products/${category.slug}`}
                    className="group flex h-full flex-col overflow-hidden rounded-xl bg-card ring-1 ring-border transition-shadow hover:shadow-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
                  >
                    <div className="relative aspect-[4/3] overflow-hidden bg-background">
                      {category.image ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={category.image}
                          alt={`${category.name} print examples`}
                          width={1152}
                          height={864}
                          loading="lazy"
                          decoding="async"
                          className="absolute inset-0 h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.04]"
                        />
                      ) : null}
                      {category.slug === popularSlug && !query ? (
                        <span className="absolute left-3 top-3 rounded-full bg-background/95 px-3 py-1 font-mono text-[11px] font-bold uppercase tracking-wider">
                          Popular
                        </span>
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
              ))}
            </ul>
          ) : (
            <div className="rounded-xl border bg-card p-8 text-center">
              <p className="text-muted-foreground">
                No products match &ldquo;{searchTerm ?? query}&rdquo;.{" "}
                <Link
                  href="/print-products"
                  className="font-medium text-foreground underline decoration-primary decoration-2 underline-offset-4"
                >
                  Browse all products
                </Link>
              </p>
            </div>
          )}
        </div>
      </section>

      {otherCategories.length > 0 ? (
        <section className="mx-auto flex max-w-7xl flex-col gap-5 px-4 py-12 md:px-6 md:py-16">
          <div className="flex flex-col gap-2">
            <p className="font-mono text-xs font-bold uppercase tracking-[0.16em] text-muted-foreground">
              More ways to make it yours
            </p>
            <h2 className="text-2xl font-bold tracking-tight">
              A little help choosing?
            </h2>
            <p className="max-w-2xl leading-relaxed text-muted-foreground">
              Every project has its own job to do. Browse the details on each
              category page, or get in touch for a custom quote.
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Button asChild variant="outline" className="gap-2">
              <Link href="/about">
                How we work{" "}
                <LuArrowRight className="size-4" aria-hidden="true" />
              </Link>
            </Button>
            <Button
              asChild
              variant="ghost"
              className="underline decoration-primary decoration-2 underline-offset-4"
            >
              <Link href="/contact-us">Request a quote</Link>
            </Button>
          </div>
        </section>
      ) : null}
    </>
  );
}
