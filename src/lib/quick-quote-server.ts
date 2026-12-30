/** Computes QuickQuote's default price server-side so it ships in the initial HTML. */

import type { QuickQuoteProduct } from "./catalog";
import { getPricing } from "./payload-data";
import {
  type QuickQuoteInitialQuote,
  quickQuoteDefaultSelection,
} from "./quick-quote";
import { resolveStorefrontQuote } from "./storefront-quote";

export async function getQuickQuoteInitialQuote(
  products: QuickQuoteProduct[]
): Promise<QuickQuoteInitialQuote | null> {
  const first = products[0];
  if (!first) return null;
  const selection = quickQuoteDefaultSelection(first);
  if (selection.quantity == null) return null;

  try {
    const result = await resolveStorefrontQuote({
      product: first.product,
      optionIds: selection.optionIds,
      quantity: selection.quantity,
      pricing: await getPricing(true),
    });
    if (!result.ok || result.price == null) return null;
    return {
      productId: first.product.id,
      quantity: selection.quantity,
      optionKey: selection.optionIds.join(","),
      price: result.price,
    };
  } catch {
    // Fall back to the widget's client fetch when the server cannot quote.
    return null;
  }
}
