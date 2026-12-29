import type { CatalogCategory } from "@/lib/catalog";
import { responsiveImage } from "@/lib/responsive-image";
import { cn } from "@/utils/cn";
import { StorefrontLink } from "@/components/storefront-link";
import { LuArrowRight } from "react-icons/lu";

/**
 * Featured-category rail: the home hero's "Shop by category" rail, the
 * category page's "Explore other print categories" rail, and the product
 * page's "More print categories" rail (set via `title`, with `excludeSlug`
 * dropping the current category). Shows an honest "from $X" (computed from
 * real Payload pricing) or "Price on request" when none of the category's
 * products has a price.
 */
export function ShopByProduct({
  categories,
  title = "Shop by category",
  excludeSlug = null,
}: {
  categories: CatalogCategory[];
  /** Rail heading; the product page reuses this rail as "More print categories". */
  title?: string;
  /** Category to leave out (the product page's own category). */
  excludeSlug?: string | null;
}) {
  const featured = categories.filter(
    (category) => category.featured && category.slug !== excludeSlug
  );

  if (featured.length === 0) return null;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-end justify-between gap-4">
        <h2 className="text-xl font-bold tracking-tight md:text-2xl">
          {title}
        </h2>
        <StorefrontLink
          href="/print-products"
          className="flex items-center gap-1 text-sm font-medium underline decoration-primary decoration-2 underline-offset-4"
        >
          View all
          <LuArrowRight className="size-3.5" aria-hidden="true" />
        </StorefrontLink>
      </div>
      <ul
        className={cn(
          "-mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-2 md:mx-0 md:grid md:grid-cols-3 md:overflow-visible md:px-0",
          featured.length === 5 ? "lg:grid-cols-5" : "lg:grid-cols-6"
        )}
      >
        {featured.map((category) => (
          <li
            key={category.slug}
            className="w-40 shrink-0 snap-start md:w-auto"
          >
            <StorefrontLink
              href={`/print-products/${category.slug}`}
              className="group flex flex-col gap-2"
            >
              <span className="relative block aspect-square overflow-hidden rounded-xl bg-card ring-1 ring-border">
                {category.image && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={category.image}
                    srcSet={responsiveImage(category.image).srcSet}
                    sizes="(min-width: 768px) 20vw, 160px"
                    alt=""
                    width={1024}
                    height={1024}
                    loading="lazy"
                    decoding="async"
                    className="absolute inset-0 h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                  />
                )}
              </span>
              <span className="flex flex-col">
                <span className="font-medium leading-snug">
                  {category.name}
                </span>
                {category.fromPrice != null ? (
                  <span className="text-sm text-muted-foreground">
                    from{" "}
                    <span className="font-medium text-foreground">
                      ${category.fromPrice.toLocaleString("en-CA")}
                    </span>
                  </span>
                ) : (
                  <span className="text-sm text-muted-foreground">
                    Price on request
                  </span>
                )}
              </span>
            </StorefrontLink>
          </li>
        ))}
      </ul>
    </div>
  );
}
