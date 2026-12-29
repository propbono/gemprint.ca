/**
 * Server-only QuickQuote default quote: computes the price the home hero shows
 * before hydration so it is part of the initial HTML (no client fetch on the
 * critical path, issue #158). Option/quantity changes still quote via
 * `POST /api/storefront/price`.
 */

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
    // A quote failure must never break the storefront page; the client
    // widget falls back to its existing fetch when no initial quote is passed.
    return null;
  }
}
