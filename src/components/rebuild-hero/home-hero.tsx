import { Highlight } from "@/components/rebuild-ui";
import { StorefrontLink } from "@/components/storefront-link";
import { type CatalogCategory, buildQuickQuoteProducts } from "@/lib/catalog";
import type { QuickQuoteInitialQuote } from "@/lib/quick-quote";
import { LuClock, LuFileCheck2, LuMapPin, LuTruck } from "react-icons/lu";
import { QuickQuote } from "./quick-quote";
import { ShopByProduct } from "./shop-by-product";

const promises = [
  {
    icon: LuFileCheck2,
    title: "Free file check",
    detail: "A real person proofs every order",
  },
  {
    icon: LuClock,
    title: "Next-day rush",
    detail: "On cards, flyers & signs",
  },
  {
    icon: LuTruck,
    title: "Ships Canada & USA",
    detail: "Or pick up free in Toronto",
  },
];

/**
 * The rebuild-kit home hero: muted background, mono eyebrow, H1 with the cyan
 * highlighter bar under "tomorrow.", CTAs, three proof promises, the instant
 * price widget (wired to live Payload pricing) and the "Shop by category" rail.
 */
export function HomeHero({
  catalog,
  initialQuote = null,
}: {
  catalog: CatalogCategory[];
  initialQuote?: QuickQuoteInitialQuote | null;
}) {
  const quoteProducts = buildQuickQuoteProducts(catalog);

  return (
    <section aria-labelledby="hero-title" className="bg-muted">
      <div className="mx-auto flex max-w-7xl flex-col gap-12 px-4 py-10 md:px-6 md:py-14 lg:gap-16">
        <div className="grid items-center gap-10 lg:grid-cols-[1fr_1.25fr] lg:gap-14">
          <div className="flex flex-col gap-6">
            <p className="flex items-center gap-2 font-mono text-sm text-muted-foreground">
              <LuMapPin className="size-4 text-primary" aria-hidden="true" />
              Printed in Toronto since 2017
            </p>

            <h1
              id="hero-title"
              className="text-4xl font-bold leading-[1.05] tracking-tight sm:text-5xl xl:text-6xl"
            >
              <span className="block">Price it. Upload it.</span>
              Pick it up <Highlight>tomorrow.</Highlight>
            </h1>

            <p className="max-w-lg text-lg leading-relaxed text-muted-foreground text-pretty">
              Business cards, flyers, postcards and signs with honest, upfront
              pricing. Configure your print, see the total instantly, and check
              out in minutes.
            </p>

            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <StorefrontLink
                href="/print-products"
                className="flex h-12 items-center justify-center rounded-lg bg-primary px-6 text-base font-bold text-primary-foreground hover:bg-primary/90"
              >
                Shop all products
              </StorefrontLink>
              <StorefrontLink
                href="/contact-us"
                className="flex h-12 items-center px-4 text-base font-medium text-foreground underline decoration-primary decoration-2 underline-offset-4"
              >
                No design yet? We&apos;ll make it
              </StorefrontLink>
            </div>

            <ul className="grid gap-4 border-t border-foreground/10 pt-6 sm:grid-cols-3">
              {promises.map(({ icon: Icon, title, detail }) => (
                <li
                  key={title}
                  className="flex items-start gap-3 sm:flex-col sm:gap-2"
                >
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-background ring-1 ring-border">
                    <Icon className="size-4" aria-hidden="true" />
                  </span>
                  <span className="flex flex-col">
                    <span className="text-sm font-medium">{title}</span>
                    <span className="text-sm leading-snug text-muted-foreground">
                      {detail}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </div>

          {quoteProducts.length > 0 && (
            <QuickQuote products={quoteProducts} initialQuote={initialQuote} />
          )}
        </div>

        <ShopByProduct categories={catalog} />
      </div>
    </section>
  );
}
