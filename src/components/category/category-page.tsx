import { ShopByProduct } from "@/components/rebuild-hero/shop-by-product";
import { Button } from "@/components/ui/button";
import type { CatalogCategory } from "@/lib/catalog";
import { responsiveImage } from "@/lib/responsive-image";
import { StorefrontLink } from "@/components/storefront-link";
import { LuArrowRight, LuCheck, LuClock, LuMapPin } from "react-icons/lu";

export type CategoryPageCard = {
  key: string | number;
  title: string;
  description: string;
  image: string;
  fromPrice: number | null;
  href: string;
};

export type CategoryPageContent = {
  eyebrow: string;
  description: string;
  heroImage: string;
  featureTitle: string;
  featureDescription: string;
};

type CategoryPageProps = {
  slug: string;
  title: string;
  content: CategoryPageContent;
  cards: CategoryPageCard[];
  railCategories: CatalogCategory[];
};

const TRUST_ITEMS = [
  { icon: LuCheck, label: "Free file check" },
  { icon: LuClock, label: "Rush options available" },
  { icon: LuMapPin, label: "Toronto pickup" },
];

/**
 * Rebuild-kit v2 category page: breadcrumb → hero (eyebrow, H1 "… printed in
 * Toronto", description, CTAs, trust line, hero banner) → live product grid
 * with "From $X" pills → feature band → "Explore other print categories" rail.
 * Every price and link comes from the live catalogue; only the editorial copy
 * and photography come from the kit.
 */
export function CategoryPage({
  slug,
  title,
  content,
  cards,
  railCategories,
}: CategoryPageProps) {
  return (
    <>
      <div className="mx-auto flex max-w-7xl flex-col gap-6 px-4 py-6 md:px-6 md:py-10">
        <nav aria-label="Breadcrumb">
          <ol className="flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
            <li>
              <StorefrontLink
                className="transition-colors hover:text-foreground"
                href="/"
              >
                Home
              </StorefrontLink>
            </li>
            <li aria-hidden="true" className="text-muted-foreground/60">
              /
            </li>
            <li>
              <StorefrontLink
                className="transition-colors hover:text-foreground"
                href="/print-products"
              >
                Print products
              </StorefrontLink>
            </li>
            <li aria-hidden="true" className="text-muted-foreground/60">
              /
            </li>
            <li>
              <span aria-current="page" className="font-normal text-foreground">
                {title}
              </span>
            </li>
          </ol>
        </nav>

        <section className="grid overflow-hidden rounded-2xl bg-muted md:grid-cols-[1.05fr_0.95fr]">
          <div className="flex flex-col items-start justify-center gap-5 p-6 sm:p-10 md:p-12">
            <p className="font-mono text-xs font-bold uppercase tracking-[0.16em] text-muted-foreground">
              {content.eyebrow}
            </p>
            <h1 className="max-w-xl text-balance text-4xl font-bold tracking-tight md:text-5xl">
              {title} printed in Toronto
            </h1>
            <p className="max-w-xl text-pretty text-lg leading-relaxed text-muted-foreground">
              {content.description}
            </p>
            <div className="flex flex-wrap gap-3">
              <Button asChild className="h-11 gap-2 font-bold">
                <a href="#products">
                  Explore products{" "}
                  <LuArrowRight className="size-4" aria-hidden="true" />
                </a>
              </Button>
              <Button asChild variant="outline" className="h-11">
                <StorefrontLink href="/contact-us">
                  Request a custom quote
                </StorefrontLink>
              </Button>
            </div>
            <ul className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-muted-foreground">
              {TRUST_ITEMS.map(({ icon: Icon, label }) => (
                <li key={label} className="flex items-center gap-1.5">
                  <Icon className="size-4 text-foreground" aria-hidden="true" />
                  {label}
                </li>
              ))}
            </ul>
          </div>
          <div className="relative min-h-64 md:min-h-[27rem]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={content.heroImage}
              srcSet={responsiveImage(content.heroImage).srcSet}
              sizes="(min-width: 768px) 46vw, (min-width: 640px) 100vw, min(100vw, 260px)"
              alt={`${title} printed by Gemprint`}
              width={1152}
              height={864}
              fetchPriority="high"
              className="absolute inset-0 h-full w-full object-cover"
            />
          </div>
        </section>

        <section
          id="products"
          aria-labelledby="products-heading"
          className="flex scroll-mt-36 flex-col gap-6 pt-8 md:pt-12"
        >
          <div className="flex flex-col gap-2">
            <p className="font-mono text-xs font-bold uppercase tracking-[0.16em] text-muted-foreground">
              Choose your format
            </p>
            <h2
              id="products-heading"
              className="text-balance text-3xl font-bold tracking-tight"
            >
              Explore {title.toLowerCase()}
            </h2>
            <p className="max-w-2xl leading-relaxed text-muted-foreground">
              Compare popular formats and finishes, then configure your print
              run.
            </p>
          </div>
          {cards.length > 0 ? (
            <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {cards.map((card) => (
                <li key={card.key}>
                  <StorefrontLink
                    href={card.href}
                    className="group flex h-full flex-col overflow-hidden rounded-xl bg-card ring-1 ring-border transition-shadow hover:shadow-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
                  >
                    <div className="relative aspect-[4/3] overflow-hidden bg-muted">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={card.image}
                        srcSet={responsiveImage(card.image).srcSet}
                        sizes="(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 240px"
                        alt={card.title}
                        width={1152}
                        height={864}
                        loading="lazy"
                        decoding="async"
                        className="absolute inset-0 h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.04]"
                      />
                      <span className="absolute bottom-3 right-3 rounded-full bg-background/95 px-3 py-1 font-mono text-xs font-bold">
                        {card.fromPrice != null
                          ? `From $${card.fromPrice.toLocaleString("en-CA")}`
                          : "Price on request"}
                      </span>
                    </div>
                    <div className="flex flex-1 flex-col gap-3 p-5">
                      <h3 className="text-lg font-bold leading-snug">
                        {card.title}
                      </h3>
                      <p className="flex-1 text-sm leading-relaxed text-muted-foreground">
                        {card.description}
                      </p>
                      <span className="flex items-center gap-2 text-sm font-medium underline decoration-primary decoration-2 underline-offset-4">
                        Configure and price{" "}
                        <LuArrowRight
                          className="size-4 transition-transform group-hover:translate-x-1"
                          aria-hidden="true"
                        />
                      </span>
                    </div>
                  </StorefrontLink>
                </li>
              ))}
            </ul>
          ) : (
            <div className="rounded-xl border bg-card p-8 text-center">
              <p className="text-muted-foreground">
                We are adding more products. In the meantime{" "}
                <StorefrontLink
                  href="/contact-us"
                  className="font-medium text-foreground underline decoration-primary decoration-2 underline-offset-4"
                >
                  request a quote
                </StorefrontLink>
                .
              </p>
            </div>
          )}
        </section>

        <section className="grid gap-6 rounded-2xl border p-6 md:grid-cols-[0.8fr_1.2fr] md:items-center md:p-8">
          <div className="flex flex-col gap-2">
            <p className="font-mono text-xs font-bold uppercase tracking-[0.16em] text-muted-foreground">
              Made for your next order
            </p>
            <h2 className="text-balance text-2xl font-bold tracking-tight">
              {content.featureTitle}
            </h2>
          </div>
          <p className="text-base leading-relaxed text-muted-foreground">
            {content.featureDescription}
          </p>
        </section>
      </div>

      <section className="bg-muted">
        <div className="mx-auto max-w-7xl px-4 py-12 md:px-6">
          <ShopByProduct
            categories={railCategories}
            title="Explore other print categories"
            excludeSlug={slug}
          />
        </div>
      </section>
    </>
  );
}
