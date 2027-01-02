/** Shared server-side quote path for the price API and the SSR QuickQuote default. */

import { getPricing } from "./payload-data";
import {
  type QuotePriceRow,
  resolveCombinationRetailPrice,
} from "./prices/quote";
import {
  DEFAULT_MARKUP,
  type StorefrontConfig,
  resolveMarkup,
  validateCombination,
} from "./storefront";

export type QuotableProduct = StorefrontConfig & {
  id: number;
  name?: string | null;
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

export function validateQuoteSelection(
  product: StorefrontConfig,
  optionIds: number[],
  quantity: number
): QuoteValidation {
  return validateCombination(product, optionIds, quantity);
}

export async function resolveQuotedPriceForCombination(args: {
  product: Pick<
    QuotableProduct,
    "id" | "name" | "sinaLiteProductId" | "markup" | "optionGroups"
  >;
  optionIds: number[];
  pricing: StorefrontPricing;
  /** Optional shared per-request row loader for batch quotes. */
  getPriceRows?: (productId: number) => Promise<QuotePriceRow[]>;
}): Promise<number | null> {
  const markup = resolveMarkup(
    args.product.markup,
    args.pricing?.defaultMarkup ?? DEFAULT_MARKUP
  );
  const { price } = await resolveCombinationRetailPrice({
    product: {
      id: args.product.id,
      name: args.product.name,
      sinaLiteProductId: args.product.sinaLiteProductId,
      optionGroups: args.product.optionGroups,
    },
    optionIds: args.optionIds,
    markup,
    priceRefreshDays: args.pricing?.priceRefreshDays,
    deps: args.getPriceRows ? { getPriceRows: args.getPriceRows } : undefined,
  });
  return price;
}

export type StorefrontQuoteResult =
  | { ok: true; price: number | null }
  | { ok: false; error: string };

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
