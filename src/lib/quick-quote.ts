/** Shared QuickQuote default selection and initial-quote contracts. */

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

/** Default quote for the widget's first product; unpriceable quotes are not seeded. */
export type QuickQuoteInitialQuote = {
  productId: number;
  quantity: number;
  optionKey: string;
  price: number | null;
};
