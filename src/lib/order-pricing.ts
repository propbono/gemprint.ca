/**
 * Server-side order quoting. Checkout never trusts a client-supplied price: it
 * re-runs the same price path as the `/api/storefront/price` endpoint for every
 * line, using only the product id + variant SKU + chosen option ids + quantity.
 * Prices come from Payload's stored SinaLite price matrix (`product-prices`,
 * with `priceOverride` winning over `basePrice × markup`), falling back to the
 * live SinaLite quote only when no stored row matches the combination.
 */

import type { Product, ProductCategory } from "@/payload-types";
import { resolveDesignFee } from "./design-service";
import {
  getActiveProductById,
  getPricing,
  getProductCategoryById,
  getProductPriceRows,
} from "./payload-data";
import { storedCombinationPrice } from "./prices/storefront-prices";
import { fetchSinaLitePrice } from "./sinalite";
import {
  DEFAULT_MARKUP,
  computeStorefrontPrice,
  resolveMarkup,
  validateCombination,
} from "./storefront";

export type QuoteLineInput = {
  productId: number;
  variantId: string;
  optionIds: number[];
  quantity: number;
};

export type QuoteLineResult =
  | {
      ok: true;
      product: Product;
      unitPrice: number;
      currency: string;
      /** Authoritative flat design fee (CAD) for this product's category. */
      designFee: number;
      fullOptionIds: number[];
      optionLabels: string[];
    }
  | { ok: false; error: string; status: number };

/** Resolves the product's category record (populated object or id lookup). */
async function categoryForProduct(
  product: Product
): Promise<ProductCategory | null> {
  const category = product.category;
  if (category == null) return null;
  if (typeof category === "number") return getProductCategoryById(category);
  return category;
}

/** Server-derived labels for the chosen (non-qty) option ids, in selection order. */
function optionLabelsFor(product: Product, optionIds: number[]): string[] {
  const idToLabel = new Map<number, string>();
  for (const group of product.optionGroups ?? []) {
    if (group.group === "qty") continue;
    for (const option of group.values ?? []) {
      idToLabel.set(option.optionId, option.value);
    }
  }
  const labels: string[] = [];
  for (const id of optionIds) {
    const label = idToLabel.get(id);
    if (label != null) labels.push(label);
  }
  return labels;
}

/**
 * Quotes one checkout line. `unitPrice` is the quoted total for that quantity
 * break (the SinaLite price is already the total for the quantity — see
 * `src/lib/cart.ts`).
 */
export async function quoteStorefrontLine(
  input: QuoteLineInput
): Promise<QuoteLineResult> {
  const product = await getActiveProductById(input.productId);
  if (!product || product.active !== true) {
    return {
      ok: false,
      error: "One or more items are no longer available.",
      status: 404,
    };
  }
  if (product.sinaLiteProductId !== input.variantId) {
    return {
      ok: false,
      error: `"${product.name}" changed since it was added — please review your cart.`,
      status: 404,
    };
  }

  const combination = validateCombination(
    product,
    input.optionIds,
    input.quantity
  );
  if (!combination.ok) {
    return {
      ok: false,
      error: `Invalid selection for "${product.name}": ${combination.error}`,
      status: 400,
    };
  }

  const [pricing, priceRows] = await Promise.all([
    getPricing(),
    getProductPriceRows(product.id),
  ]);
  const markup = resolveMarkup(
    product.markup,
    pricing?.defaultMarkup ?? DEFAULT_MARKUP
  );

  let unitPrice = storedCombinationPrice(
    priceRows,
    combination.optionIds,
    markup
  );
  if (unitPrice === null) {
    // No stored row for this combination — fall back to the live quote.
    const sinaLitePrice = await fetchSinaLitePrice(
      product.sinaLiteProductId,
      combination.optionIds
    );
    if (sinaLitePrice === null) {
      return {
        ok: false,
        error: `We could not price "${product.name}" right now — please contact us for a quote.`,
        status: 422,
      };
    }
    unitPrice = computeStorefrontPrice(sinaLitePrice, markup);
  }
  // The design-service fee comes from the category record (editable in admin),
  // falling back to the standard slug table / $49 when unset.
  const designFee = resolveDesignFee(await categoryForProduct(product));

  return {
    ok: true,
    product,
    unitPrice,
    designFee,
    currency: "CAD",
    fullOptionIds: combination.optionIds,
    optionLabels: optionLabelsFor(product, input.optionIds),
  };
}
