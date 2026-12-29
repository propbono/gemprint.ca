import { describe, expect, it } from "vitest";
import {
  FUNNEL_EVENTS,
  buildAddToCartProps,
  buildArtworkUploadedProps,
  buildCartViewedProps,
  buildCheckoutFailedProps,
  buildCheckoutStartedProps,
  buildContactSubmitProps,
  buildOrderPlacedProps,
  buildPriceQuotedProps,
  buildSearchSelectProps,
  buildStartOrderClickedProps,
} from "./analytics";

describe("FUNNEL_EVENTS", () => {
  it("exposes the documented funnel event names", () => {
    expect(FUNNEL_EVENTS).toEqual({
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
    });
  });
});

describe("buildPriceQuotedProps", () => {
  it("builds product, quantity, option count and price properties", () => {
    expect(
      buildPriceQuotedProps({
        productId: 12,
        productSlug: "aq-business-cards",
        productName: "AQ Business Cards",
        category: "business-cards",
        quantity: 500,
        optionCount: 4,
        price: 129.006,
      })
    ).toEqual({
      product_id: 12,
      product_slug: "aq-business-cards",
      product_name: "AQ Business Cards",
      category: "business-cards",
      quantity: 500,
      option_count: 4,
      price: 129.01,
      currency: "CAD",
    });
  });

  it("omits absent category and a null (on-request) price", () => {
    const props = buildPriceQuotedProps({
      productId: 12,
      productSlug: null,
      productName: "AQ Business Cards",
      category: null,
      quantity: null,
      optionCount: 0,
      price: null,
    });
    expect(props).toEqual({
      product_id: 12,
      product_name: "AQ Business Cards",
      option_count: 0,
      currency: "CAD",
    });
    expect(props).not.toHaveProperty("price");
    expect(props).not.toHaveProperty("category");
    expect(props).not.toHaveProperty("product_slug");
  });
});

describe("buildStartOrderClickedProps", () => {
  it("tags the widget as the source and carries product and quantity", () => {
    expect(
      buildStartOrderClickedProps({
        productId: 12,
        productSlug: "aq-business-cards",
        productName: "AQ Business Cards",
        category: "business-cards",
        quantity: 500,
        price: 129.01,
      })
    ).toEqual({
      source: "instant_price_widget",
      product_id: 12,
      product_slug: "aq-business-cards",
      product_name: "AQ Business Cards",
      category: "business-cards",
      quantity: 500,
      price: 129.01,
    });
  });
});

describe("buildAddToCartProps", () => {
  it("builds product id/slug/name, category, quantity, line price and options", () => {
    expect(
      buildAddToCartProps({
        productId: 12,
        productSlug: "aq-business-cards",
        productName: "AQ Business Cards",
        category: "business-cards",
        quantity: 250,
        linePrice: 79.5,
        currency: "CAD",
        optionCount: 6,
      })
    ).toEqual({
      product_id: 12,
      product_slug: "aq-business-cards",
      product_name: "AQ Business Cards",
      category: "business-cards",
      quantity: 250,
      line_price: 79.5,
      currency: "CAD",
      option_count: 6,
    });
  });

  it("omits an unknown option count and rounds the line price", () => {
    expect(
      buildAddToCartProps({
        productId: 1,
        quantity: 100,
        linePrice: 10.006,
      })
    ).toEqual({
      product_id: 1,
      quantity: 100,
      line_price: 10.01,
      currency: "CAD",
    });
  });
});

describe("buildArtworkUploadedProps", () => {
  it("records success and failure with the category", () => {
    expect(buildArtworkUploadedProps({ ok: true, category: "flyers" })).toEqual(
      { ok: true, category: "flyers" }
    );
    expect(buildArtworkUploadedProps({ ok: false, category: null })).toEqual({
      ok: false,
    });
  });
});

describe("buildCartViewedProps / buildCheckoutStartedProps", () => {
  it("builds line count and subtotal", () => {
    expect(buildCartViewedProps({ lineCount: 2, subtotal: 199.996 })).toEqual({
      line_count: 2,
      subtotal: 200,
      currency: "CAD",
    });
    expect(
      buildCheckoutStartedProps({ lineCount: 2, subtotal: 199.99 })
    ).toEqual({
      source: "cart",
      line_count: 2,
      subtotal: 199.99,
      currency: "CAD",
    });
  });
});

describe("buildOrderPlacedProps", () => {
  it("carries the order number, item count and every amount", () => {
    expect(
      buildOrderPlacedProps({
        orderNumber: "GM-2026-0042",
        itemCount: 3,
        subtotal: 300,
        hst: 39,
        shipping: 15,
        total: 354,
      })
    ).toEqual({
      order_number: "GM-2026-0042",
      item_count: 3,
      subtotal: 300,
      hst: 39,
      shipping: 15,
      total: 354,
      currency: "CAD",
    });
  });
});

describe("buildCheckoutFailedProps", () => {
  it("carries the reason and item count, omitting a missing reason", () => {
    expect(
      buildCheckoutFailedProps({
        reason: "Please sign in to place an order.",
        itemCount: 1,
      })
    ).toEqual({
      reason: "Please sign in to place an order.",
      item_count: 1,
    });
    expect(buildCheckoutFailedProps({ itemCount: 0 })).toEqual({
      item_count: 0,
    });
  });
});

describe("buildContactSubmitProps", () => {
  it("carries the referral source and inquiry type, omitting blanks", () => {
    expect(
      buildContactSubmitProps({
        referralSource: "Google Maps",
        inquiryType: "Flyers",
      })
    ).toEqual({ referral_source: "Google Maps", inquiry_type: "Flyers" });
    expect(
      buildContactSubmitProps({ referralSource: "", inquiryType: undefined })
    ).toEqual({});
  });
});

describe("buildSearchSelectProps", () => {
  it("carries the query length, result type and slug, omitting a null slug", () => {
    expect(
      buildSearchSelectProps({
        queryLength: 5,
        resultType: "product",
        resultSlug: "business-cards-16pt-aq",
      })
    ).toEqual({
      query_length: 5,
      result_type: "product",
      result_slug: "business-cards-16pt-aq",
    });
    const seeAll = buildSearchSelectProps({
      queryLength: 5,
      resultType: "see_all",
      resultSlug: null,
    });
    expect(seeAll).toEqual({ query_length: 5, result_type: "see_all" });
    expect(seeAll).not.toHaveProperty("result_slug");
  });
});
