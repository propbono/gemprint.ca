/**
 * Storefront conversion-funnel event names and pure property builders.
 *
 * No PostHog import and no side effects live here so the payload shapes can be
 * unit-tested. Every builder returns only non-PII, non-null properties:
 * product ids/slugs/names, categories, quantities, option counts and amounts —
 * never a customer name, email, phone, address, file name or free text.
 *
 * The capture side lives in `src/lib/capture.ts`.
 */

import { roundMoney } from "./money";

/** Storefront conversion-funnel event names. */
export const FUNNEL_EVENTS = {
  priceQuoted: "price_quoted",
  startOrderClicked: "start_order_clicked",
  addToCart: "add_to_cart",
  artworkUploaded: "artwork_uploaded",
  cartViewed: "cart_viewed",
  checkoutStarted: "checkout_started",
  orderPlaced: "order_placed",
  checkoutFailed: "checkout_failed",
  contactSubmit: "contact_submit",
  searchSelect: "search_select",
} as const;

export type FunnelEvent = (typeof FUNNEL_EVENTS)[keyof typeof FUNNEL_EVENTS];

/** Pure: drop null/undefined/blank properties so absent data is omitted. */
function compact(properties: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(properties)) {
    if (value === null || value === undefined) continue;
    if (typeof value === "string" && value.trim() === "") continue;
    result[key] = value;
  }
  return result;
}

export type ProductRef = {
  productId: number;
  productSlug?: string | null;
  productName?: string | null;
  category?: string | null;
};

function productProps(ref: ProductRef): Record<string, unknown> {
  return {
    product_id: ref.productId,
    product_slug: ref.productSlug,
    product_name: ref.productName,
    category: ref.category,
  };
}

export type PriceQuotedInput = ProductRef & {
  quantity: number | null;
  optionCount: number;
  price: number | null;
  currency?: string | null;
};

/** Instant-price widget: one event per settled quote. */
export function buildPriceQuotedProps(
  input: PriceQuotedInput
): Record<string, unknown> {
  return compact({
    ...productProps(input),
    quantity: input.quantity,
    option_count: input.optionCount,
    price: input.price == null ? null : roundMoney(input.price),
    currency: input.currency ?? "CAD",
  });
}

export type StartOrderClickedInput = ProductRef & {
  quantity: number | null;
  price?: number | null;
};

/** Instant-price widget: the "Start this order" link was clicked. */
export function buildStartOrderClickedProps(
  input: StartOrderClickedInput
): Record<string, unknown> {
  return compact({
    source: "instant_price_widget",
    ...productProps(input),
    quantity: input.quantity,
    price: input.price == null ? null : roundMoney(input.price),
  });
}

export type AddToCartInput = ProductRef & {
  quantity: number;
  linePrice: number;
  currency?: string | null;
  optionCount?: number | null;
};

/** Product configurator: a configured line was added to the cart. */
export function buildAddToCartProps(
  input: AddToCartInput
): Record<string, unknown> {
  return compact({
    ...productProps(input),
    quantity: input.quantity,
    line_price: roundMoney(input.linePrice),
    currency: input.currency ?? "CAD",
    option_count: input.optionCount,
  });
}

export type ArtworkUploadedInput = {
  ok: boolean;
  category?: string | null;
};

/** Cart: a print-ready artwork upload finished (ok) or failed. */
export function buildArtworkUploadedProps(
  input: ArtworkUploadedInput
): Record<string, unknown> {
  return compact({
    ok: input.ok,
    category: input.category,
  });
}

export type CartViewedInput = { lineCount: number; subtotal: number };

/** Cart page viewed, once per page view after the cart hydrates. */
export function buildCartViewedProps(
  input: CartViewedInput
): Record<string, unknown> {
  return compact({
    line_count: input.lineCount,
    subtotal: roundMoney(input.subtotal),
    currency: "CAD",
  });
}

export type CheckoutStartedInput = { lineCount: number; subtotal: number };

/** Cart: the "Secure checkout" link was clicked. */
export function buildCheckoutStartedProps(
  input: CheckoutStartedInput
): Record<string, unknown> {
  return compact({
    source: "cart",
    line_count: input.lineCount,
    subtotal: roundMoney(input.subtotal),
    currency: "CAD",
  });
}

export type OrderPlacedInput = {
  orderNumber: string;
  itemCount: number;
  subtotal: number;
  hst: number;
  shipping: number;
  total: number;
};

/** Checkout: the server accepted the order (quote request). */
export function buildOrderPlacedProps(
  input: OrderPlacedInput
): Record<string, unknown> {
  return compact({
    order_number: input.orderNumber,
    item_count: input.itemCount,
    subtotal: roundMoney(input.subtotal),
    hst: roundMoney(input.hst),
    shipping: roundMoney(input.shipping),
    total: roundMoney(input.total),
    currency: "CAD",
  });
}

export type CheckoutFailedInput = {
  reason?: string | null;
  itemCount: number;
};

/** Checkout: the server rejected the order or the request failed. */
export function buildCheckoutFailedProps(
  input: CheckoutFailedInput
): Record<string, unknown> {
  return compact({
    reason: input.reason,
    item_count: input.itemCount,
  });
}

export type ContactSubmitInput = {
  referralSource?: string | null;
  inquiryType?: string | null;
};

/** Contact form: a message was accepted. */
export function buildContactSubmitProps(
  input: ContactSubmitInput
): Record<string, unknown> {
  return compact({
    referral_source: input.referralSource,
    inquiry_type: input.inquiryType,
  });
}

export type SearchSelectResultType = "product" | "category" | "see_all";

export type SearchSelectInput = {
  queryLength: number;
  resultType: SearchSelectResultType;
  resultSlug?: string | null;
};

/** Search combobox: a suggestion row or the see-all row was chosen. */
export function buildSearchSelectProps(
  input: SearchSelectInput
): Record<string, unknown> {
  return compact({
    query_length: input.queryLength,
    result_type: input.resultType,
    result_slug: input.resultSlug,
  });
}
