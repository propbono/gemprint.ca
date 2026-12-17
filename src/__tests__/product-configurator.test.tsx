import { CartProvider, useCart } from "@/components/cart/cart-provider";
import { ProductConfigurator } from "@/components/product-configurator/product-configurator";
import { cartTotal } from "@/lib/cart";
import type { StorefrontVariant } from "@/lib/storefront";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const variants: StorefrontVariant[] = [
  {
    name: "14pt + AQ",
    sinaLiteProductId: "2",
    minQuantity: 250,
    maxQuantity: 500,
    optionGroups: [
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
    ],
  },
];

function CartProbe() {
  const { state } = useCart();
  const totalQuantity = state.lines.reduce((sum, l) => sum + l.quantity, 0);
  return (
    <div data-testid="cart-probe">
      {state.lines.length}:{totalQuantity}:{cartTotal(state)}
    </div>
  );
}

function renderConfigurator(props: {
  productId?: number;
  variants: StorefrontVariant[];
}) {
  return render(
    <CartProvider>
      <ProductConfigurator
        productId={props.productId ?? 1}
        productName="Business Cards"
        productHref="/print-products/business-cards/business-cards"
        categorySlug="business-cards"
        variants={props.variants}
      />
      <CartProbe />
    </CartProvider>
  );
}

describe("ProductConfigurator", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: unknown, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body)) as { optionIds: number[] };
        const price = body.optionIds.includes(542) ? 25 : 19;
        return {
          ok: true,
          json: async () => ({ price, onRequest: false, currency: "CAD" }),
        };
      })
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders a live price and updates it when an option changes", async () => {
    renderConfigurator({ variants });

    const initial = await screen.findByTestId("configurator-price");
    expect(initial.textContent).toBe("$19.00 CAD");

    fireEvent.click(screen.getByRole("button", { name: "3.5 x 1.75" }));

    await waitFor(() => {
      expect(screen.getByTestId("configurator-price").textContent).toBe(
        "$25.00 CAD"
      );
    });
  });

  it("shows price-on-request and disables add-to-cart when there is no price", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ price: null, onRequest: true, currency: "CAD" }),
      }))
    );

    renderConfigurator({ variants });

    await screen.findByText(/Price on request/);
    expect(screen.getByTestId("add-to-cart")).toBeDisabled();
  });

  it("defaults to the cheapest variant", async () => {
    const twoVariants: StorefrontVariant[] = [
      {
        name: "Expensive",
        sinaLiteProductId: "exp-1",
        basePrice: 20,
        optionGroups: [
          { group: "size", values: [{ optionId: 1, value: "large" }] },
          { group: "qty", values: [{ optionId: 10, value: "100" }] },
        ],
      },
      {
        name: "Cheap",
        sinaLiteProductId: "cheap-2",
        basePrice: 5,
        optionGroups: [
          { group: "size", values: [{ optionId: 2, value: "small" }] },
          { group: "qty", values: [{ optionId: 11, value: "100" }] },
        ],
      },
    ];

    const fetchMock = vi.fn(async (_input: unknown, init?: RequestInit) => ({
      ok: true,
      json: async () => ({ price: 8, onRequest: false, currency: "CAD" }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    renderConfigurator({ variants: twoVariants });
    await screen.findByTestId("configurator-price");

    const firstCall = fetchMock.mock.calls[0];
    const body = JSON.parse(String((firstCall[1] as RequestInit).body)) as {
      variantId: string;
      optionIds: number[];
    };
    expect(body.variantId).toBe("cheap-2");
    expect(body.optionIds).toEqual([2]);
  });

  it("adds a line to the cart and increments it when the same selection is added again", async () => {
    renderConfigurator({ variants });

    await screen.findByTestId("configurator-price");
    const addButton = screen.getByTestId("add-to-cart");

    fireEvent.click(addButton);
    expect(await screen.findByText(/Added to cart/)).toBeInTheDocument();
    expect(screen.getByTestId("cart-probe").textContent).toBe("1:250:19");

    fireEvent.click(addButton);
    await waitFor(() => {
      expect(screen.getByTestId("cart-probe").textContent).toBe("1:500:19");
    });
  });
});
