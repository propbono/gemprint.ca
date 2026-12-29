import { responsiveImage } from "@/lib/responsive-image";
import Link from "next/link";
import { LuArrowRight } from "react-icons/lu";
import type { RebuildHeaderCategory } from "./types";

function fromPriceLabel(value: number | null): string {
  if (value == null) return "On request";
  return `from $${value.toLocaleString("en-CA")}`;
}

/**
 * The "All products" mega menu: a 3×2 photo grid of featured categories (with
 * honest "from $" prices) plus a grey "More products" column and a
 * "Request a quote" card. `onNavigate` closes the menu when a link is clicked.
 */
export function MegaMenu({
  categories,
  onMouseEnter,
  onNavigate,
}: {
  categories: RebuildHeaderCategory[];
  onMouseEnter?: () => void;
  onNavigate?: () => void;
}) {
  const featured = categories.filter((category) => category.featured);
  const more = categories.filter((category) => !category.featured);

  return (
    <div
      onMouseEnter={onMouseEnter}
      className="absolute inset-x-0 top-full border-b bg-background shadow-sm"
    >
      <div className="mx-auto max-w-7xl px-6 py-4">
        <div className="grid w-full grid-cols-[1fr_15rem] gap-2 rounded-xl border p-2 shadow-sm">
          <ul className="grid grid-cols-3 gap-2">
            {featured.map((category) => (
              <li key={category.slug}>
                <Link
                  href={`/print-products/${category.slug}`}
                  prefetch={false}
                  onClick={onNavigate}
                  className="group/card flex flex-col gap-2 rounded-lg p-2 hover:bg-muted"
                >
                  <span className="relative block aspect-[4/3] overflow-hidden rounded-md bg-muted">
                    {category.image && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={category.image}
                        srcSet={responsiveImage(category.image).srcSet}
                        sizes="320px"
                        alt=""
                        width={1024}
                        height={1024}
                        loading="lazy"
                        decoding="async"
                        className="absolute inset-0 h-full w-full object-cover transition-transform duration-300 group-hover/card:scale-105"
                      />
                    )}
                  </span>
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="text-sm font-medium">{category.name}</span>
                    <span className="font-mono text-xs text-muted-foreground">
                      {fromPriceLabel(category.fromPrice)}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          <div className="flex flex-col justify-between gap-4 rounded-md bg-muted p-4">
            <div className="flex flex-col gap-1">
              <p className="font-mono text-xs uppercase tracking-wider text-muted-foreground">
                More products
              </p>
              <ul className="flex flex-col">
                {more.map((category) => (
                  <li key={category.slug}>
                    <Link
                      href={`/print-products/${category.slug}`}
                      prefetch={false}
                      onClick={onNavigate}
                      className="block rounded-md px-2 py-1.5 hover:bg-background"
                    >
                      <span className="block text-sm font-medium">
                        {category.name}
                      </span>
                      {category.blurb && (
                        <span className="block text-xs text-muted-foreground">
                          {category.blurb}
                        </span>
                      )}
                    </Link>
                  </li>
                ))}
                <li>
                  <Link
                    href="/print-products"
                    prefetch={false}
                    onClick={onNavigate}
                    className="flex items-center gap-1 px-2 py-1.5 text-sm font-medium text-foreground underline decoration-primary decoration-2 underline-offset-4"
                  >
                    View all products
                    <LuArrowRight className="size-3.5" aria-hidden="true" />
                  </Link>
                </li>
              </ul>
            </div>
            <div className="flex flex-col gap-2 rounded-md bg-background p-3">
              <p className="text-sm font-medium leading-snug">
                Something custom? We&apos;ll quote it within a business day.
              </p>
              <Link
                href="/contact-us"
                prefetch={false}
                onClick={onNavigate}
                className="flex w-fit items-center gap-1 text-sm font-medium text-foreground underline decoration-primary decoration-2 underline-offset-4"
              >
                Request a quote
                <LuArrowRight className="size-3.5" aria-hidden="true" />
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
