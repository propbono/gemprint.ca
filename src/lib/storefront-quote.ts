/**
 * Shared server-side storefront quote path.
 *
 * `POST /api/storefront/price` and the server-rendered home QuickQuote default
 * both resolve a retail price through this module, so the initial HTML price
 * and a later client re-quote use the exact same validation, markup and
 * write-through quote-service algorithm.
 */

import { getPricing } from "./payload-data";
import { resolveCombinationRetailPrice } from "./prices/quote";
import {
  DEFAULT_MARKUP,
  type StorefrontConfig,
  resolveMarkup,
  validateCombination,
} from "./storefront";

export type QuotableProduct = StorefrontConfig & {
  id: number;
  sinaLiteProductId: string;
  markup?: number | null;
};

export type StorefrontPricing = {
  defaultMarkup?: number | null;
  priceRefreshDays?: unknown;
} | null;

export type QuoteValidation =
  | { ok: true; optionIds: number[] }
  | { ok: false; error: string };

/** Validate a selection (options + quantity break) before quoting. */
export function validateQuoteSelection(
  product: StorefrontConfig,
  optionIds: number[],
  quantity: number
): QuoteValidation {
  return validateCombination(product, optionIds, quantity);
}

/**
 * Resolve the retail price for an already-validated SinaLite option list
 * (including the quantity option id). The caller passes the pricing global so
 * a batch quote or a page render reads it once.
 */
export async function resolveQuotedPriceForCombination(args: {
  product: Pick<QuotableProduct, "id" | "sinaLiteProductId" | "markup">;
  optionIds: number[];
  pricing: StorefrontPricing;
}): Promise<number | null> {
  const markup = resolveMarkup(
    args.product.markup,
    args.pricing?.defaultMarkup ?? DEFAULT_MARKUP
  );
  const { price } = await resolveCombinationRetailPrice({
    product: {
      id: args.product.id,
      sinaLiteProductId: args.product.sinaLiteProductId,
    },
    optionIds: args.optionIds,
    markup,
    priceRefreshDays: args.pricing?.priceRefreshDays,
  });
  return price;
}

export type StorefrontQuoteResult =
  | { ok: true; price: number | null }
  | { ok: false; error: string };

/**
 * Validate and quote one product/options/quantity selection. Used by the home
 * page to seed QuickQuote's default price on the server; pass `pricing` when
 * the caller already loaded it, otherwise the cached `getPricing()` read runs.
 */
export async function resolveStorefrontQuote(args: {
  product: QuotableProduct;
  optionIds: number[];
  quantity: number;
  pricing?: StorefrontPricing;
}): Promise<StorefrontQuoteResult> {
  const combination = validateQuoteSelection(
    args.product,
    args.optionIds,
    args.quantity
  );
  if (!combination.ok) return { ok: false, error: combination.error };
  const pricing =
    args.pricing === undefined ? await getPricing() : args.pricing;
  const price = await resolveQuotedPriceForCombination({
    product: args.product,
    optionIds: combination.optionIds,
    pricing,
  });
  return { ok: true, price };
}
