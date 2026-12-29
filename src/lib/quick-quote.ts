/**
 * Pure QuickQuote selection + initial-quote contracts shared by the server
 * render (`page.tsx`) and the client widget, so the server-seeded price is
 * computed for exactly the same default product, options and quantity the
 * widget mounts with.
 */

import {
  type QuickQuoteProduct,
  widgetDefaultOptionIds,
  widgetDefaultOptions,
  widgetDefaultQuantity,
} from "./catalog";

export type QuickQuoteDefaultSelection = {
  options: Record<string, number>;
  quantity: number | null;
  optionIds: number[];
};

export function quickQuoteDefaultSelection(
  entry: QuickQuoteProduct
): QuickQuoteDefaultSelection {
  const options = widgetDefaultOptions(entry.product, entry.categorySlug);
  return {
    options,
    quantity: widgetDefaultQuantity(entry.product),
    optionIds: widgetDefaultOptionIds(entry.product.optionGroups, options),
  };
}

/**
 * Server-rendered default quote for the widget's first product. `optionKey` is
 * the joined option ids the client uses to trust the seeded price. A quote
 * that could not be priced on the server is not seeded (the helper returns
 * `null`), so the client falls back to its own fetch/retry path.
 */
export type QuickQuoteInitialQuote = {
  productId: number;
  quantity: number;
  optionKey: string;
  price: number | null;
};
