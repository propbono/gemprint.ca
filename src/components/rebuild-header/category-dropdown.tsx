import { responsiveImage } from "@/lib/responsive-image";
import { StorefrontLink } from "@/components/storefront-link";
import type { RebuildHeaderCategory } from "./types";

/**
 * Quick category dropdown: the products inside a featured category, so a
 * visitor can jump straight to a product from the header row. The category
 * link itself still navigates to the category page. Visibility is driven by
 * the `.category-nav-menu` hover/focus-within CSS from the rebuild kit v2;
 * `isOpen` keeps the ARIA state and hidden panel in sync.
 */
export function CategoryDropdown({
  id,
  category,
  isOpen,
  alignEnd = false,
  onNavigate,
}: {
  id: string;
  category: RebuildHeaderCategory;
  isOpen: boolean;
  alignEnd?: boolean;
  onNavigate?: () => void;
}) {
  return (
    <div
      id={id}
      aria-hidden={!isOpen}
      className={`category-nav-menu absolute top-full z-50 w-80 pt-2 ${
        alignEnd ? "right-0" : "left-0"
      }`}
    >
      <ul
        aria-label={`${category.name} products`}
        className="flex flex-col gap-1 rounded-xl bg-popover p-2 text-popover-foreground shadow-lg ring-1 ring-foreground/10"
      >
        {category.products.length > 0 ? (
          category.products.map((product) => (
            <li key={product.slug}>
              <StorefrontLink
                href={`/print-products/${category.slug}/${product.slug}`}
                onClick={onNavigate}
                className="group/item flex items-center gap-3 rounded-lg p-2 transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
              >
                <span className="relative size-12 shrink-0 overflow-hidden rounded-md bg-muted">
                  {product.image && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={product.image}
                      srcSet={responsiveImage(product.image).srcSet}
                      sizes="48px"
                      alt=""
                      width={48}
                      height={48}
                      loading="lazy"
                      decoding="async"
                      className="absolute inset-0 size-full object-cover transition-transform group-hover/item:scale-110"
                    />
                  )}
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-sm font-medium">
                    {product.name}
                  </span>
                  {(product.description ?? category.blurb) ? (
                    <span className="line-clamp-1 text-xs text-muted-foreground">
                      {product.description ?? category.blurb}
                    </span>
                  ) : null}
                </span>
              </StorefrontLink>
            </li>
          ))
        ) : (
          <li className="px-3 py-2 text-sm text-muted-foreground">
            Browse the full {category.name} range.
          </li>
        )}
        <li className="border-t pt-1">
          <StorefrontLink
            href={`/print-products/${category.slug}`}
            onClick={onNavigate}
            className="flex items-center justify-between rounded-md px-3 py-2 text-sm font-medium text-primary hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
          >
            Browse all {category.name.toLowerCase()}
            <span aria-hidden="true">→</span>
          </StorefrontLink>
        </li>
      </ul>
    </div>
  );
}
