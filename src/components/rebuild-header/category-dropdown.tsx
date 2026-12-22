import Link from "next/link";
import { LuArrowRight } from "react-icons/lu";
import type { RebuildHeaderCategory } from "./types";

function productPriceLabel(value: number | null): string | null {
  if (value == null) return null;
  return `from $${value.toLocaleString("en-CA")}`;
}

/**
 * Quick category dropdown: the products inside a featured category, so a
 * visitor can jump straight to a product from the header row. The category
 * link itself still navigates to the category page.
 */
export function CategoryDropdown({
  id,
  category,
  onNavigate,
}: {
  id: string;
  category: RebuildHeaderCategory;
  onNavigate?: () => void;
}) {
  return (
    <section
      id={id}
      aria-label={`${category.name} products`}
      className="absolute left-0 top-full z-50 mt-1.5 w-80 max-w-[calc(100vw-3rem)] rounded-xl border bg-card p-2 shadow-lg"
    >
      <p className="px-2 pb-1 pt-1 font-mono text-xs uppercase tracking-wider text-muted-foreground">
        {category.name}
      </p>
      {category.products.length > 0 ? (
        <ul aria-label={`${category.name} products`} className="flex flex-col">
          {category.products.map((product) => {
            const priceLabel = productPriceLabel(product.fromPrice);
            return (
              <li key={product.slug}>
                <Link
                  href={`/print-products/${category.slug}/${product.slug}`}
                  onClick={onNavigate}
                  className="flex items-baseline justify-between gap-3 rounded-lg px-2 py-1.5 text-sm hover:bg-muted"
                >
                  <span className="font-medium">{product.name}</span>
                  {priceLabel && (
                    <span className="shrink-0 font-mono text-xs text-muted-foreground">
                      {priceLabel}
                    </span>
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="px-2 py-1.5 text-sm text-muted-foreground">
          Browse the full {category.name} range.
        </p>
      )}
      <div className="mt-1 border-t pt-1">
        <Link
          href={`/print-products/${category.slug}`}
          onClick={onNavigate}
          className="flex items-center gap-1 rounded-lg px-2 py-1.5 text-sm font-medium underline decoration-primary decoration-2 underline-offset-4 hover:bg-muted"
        >
          View all {category.name}
          <LuArrowRight className="size-3.5" aria-hidden="true" />
        </Link>
      </div>
    </section>
  );
}
