import { CartProvider } from "@/components/cart/cart-provider";
import { CartView } from "@/components/cart/cart-view";
import { ProductConfigurator } from "@/components/product-configurator/product-configurator";
import { QuickQuote } from "@/components/rebuild-hero/quick-quote";
import type { QuickQuoteProduct } from "@/lib/catalog";
import type { StorefrontOptionGroup } from "@/lib/storefront";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  captureEvent: vi.fn(),
}));

vi.mock("@/lib/capture", () => ({
  captureEvent: mocks.captureEvent,
}));

const CART_STORAGE_KEY = "gemprint:cart:v1";

const CART_LINE = {
  id: "line-1",
  productId: 1,
  productName: "Business Cards",
  productHref: "/print-products/business-cards/business-cards",
  variantId: "2",
  variantName: "14pt + AQ",
  optionIds: [4],
  optionLabels: ["3.5 x 2"],
  categorySlug: "business-cards",
  quantity: 250,
  price: 19,
  currency: "CAD",
  quotedAt: "2026-12-16T00:00:00.000Z",
  quotedQuantity: 250,
  quantitySteps: [250, 500],
  printFileId: 42,
  printFileName: "art.pdf",
};

const OPTION_GROUPS: StorefrontOptionGroup[] = [
  {
    group: "size",
    label: "Size",
    values: [
      { optionId: 4, value: "3.5 x 2" },
      { optionId: 542, value: "3.5 x 1.75" },
    ],
  },
  {
    group: "qty",
    values: [
      { optionId: 9, value: "250" },
      { optionId: 12, value: "500" },
    ],
  },
];

const QUICK_QUOTE_PRODUCT: QuickQuoteProduct = {
  slug: "business-cards",
  name: "Business Cards",
  shortName: "Business Cards",
  image: null,
  categorySlug: "business-cards",
  product: {
    id: 1,
    name: "Business Cards",
    slug: "business-cards",
    sinaLiteProductId: "2",
    minQuantity: 250,
    maxQuantity: 500,
    image: null,
    description: null,
    optionGroups: OPTION_GROUPS,
  },
};

describe("storefront funnel event wiring", () => {
  beforeEach(() => {
    localStorage.clear();
    mocks.captureEvent.mockClear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("fires cart_viewed once after hydration and checkout_started on the checkout link", async () => {
    localStorage.setItem(
      CART_STORAGE_KEY,
      JSON.stringify({ lines: [CART_LINE] })
    );

    render(
      <CartProvider>
        <CartView />
      </CartProvider>
    );

    await waitFor(() =>
      expect(mocks.captureEvent).toHaveBeenCalledWith("cart_viewed", {
        line_count: 1,
        subtotal: 19,
        currency: "CAD",
      })
    );

    fireEvent.click(screen.getByRole("link", { name: "Checkout" }));

    expect(mocks.captureEvent).toHaveBeenCalledWith("checkout_started", {
      source: "cart",
      line_count: 1,
      subtotal: 19,
      currency: "CAD",
    });

    // A single page view must not double-count cart_viewed.
    expect(
      mocks.captureEvent.mock.calls.filter(([event]) => event === "cart_viewed")
    ).toHaveLength(1);
  });

  it("fires add_to_cart with the configured product, quantity and price", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: unknown, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body)) as {
          quantities: number[];
        };
        const tiers = (body.quantities ?? []).map((quantity) => ({
          quantity,
          price: 19,
          onRequest: false,
          currency: "CAD",
        }));
        return { ok: true, json: async () => ({ tiers }) };
      })
    );

    render(
      <CartProvider>
        <ProductConfigurator
          productId={1}
          productName="Business Cards"
          productHref="/print-products/business-cards/business-cards"
          productSlug="business-cards"
          categorySlug="business-cards"
          sinaLiteProductId="2"
          minQuantity={250}
          maxQuantity={500}
          optionGroups={OPTION_GROUPS}
        />
      </CartProvider>
    );

    await waitFor(() =>
      expect(screen.getByTestId("add-to-cart")).not.toBeDisabled()
    );
    fireEvent.click(screen.getByTestId("add-to-cart"));

    await waitFor(() =>
      expect(mocks.captureEvent).toHaveBeenCalledWith(
        "add_to_cart",
        expect.objectContaining({
          product_id: 1,
          product_slug: "business-cards",
          product_name: "Business Cards",
          category: "business-cards",
          quantity: 250,
          line_price: 19,
          currency: "CAD",
        })
      )
    );
  });

  it("fires price_quoted once per settled quote and start_order_clicked from the widget", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ price: 19 }),
      }))
    );

    render(<QuickQuote products={[QUICK_QUOTE_PRODUCT]} />);

    await screen.findByText("$19.00");
    await waitFor(() =>
      expect(mocks.captureEvent).toHaveBeenCalledWith(
        "price_quoted",
        expect.objectContaining({
          product_id: 1,
          product_slug: "business-cards",
          product_name: "Business Cards",
          category: "business-cards",
          quantity: 250,
          option_count: 1,
          price: 19,
          currency: "CAD",
        })
      )
    );

    fireEvent.click(screen.getByRole("link", { name: /Start this order/ }));

    expect(mocks.captureEvent).toHaveBeenCalledWith(
      "start_order_clicked",
      expect.objectContaining({
        source: "instant_price_widget",
        product_id: 1,
        quantity: 250,
        price: 19,
      })
    );

    // A settled quote must not double-count price_quoted on re-render.
    expect(
      mocks.captureEvent.mock.calls.filter(
        ([event]) => event === "price_quoted"
      )
    ).toHaveLength(1);
  });

  it("fires price_quoted once for the server-seeded initial quote without fetching", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    render(
      <QuickQuote
        products={[QUICK_QUOTE_PRODUCT]}
        initialQuote={{
          productId: 1,
          quantity: 250,
          optionKey: "4",
          price: 19,
        }}
      />
    );

    expect(screen.getByText("$19.00")).toBeInTheDocument();
    await waitFor(() =>
      expect(mocks.captureEvent).toHaveBeenCalledWith(
        "price_quoted",
        expect.objectContaining({
          product_id: 1,
          quantity: 250,
          option_count: 1,
          price: 19,
        })
      )
    );
    expect(
      mocks.captureEvent.mock.calls.filter(
        ([event]) => event === "price_quoted"
      )
    ).toHaveLength(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
