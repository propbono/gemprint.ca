import { CartProvider } from "@/components/cart/cart-provider";
import { CartView } from "@/components/cart/cart-view";
import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

const STORAGE_KEY = "gemprint:cart:v1";

const line = {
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
};

function renderCart() {
  return render(
    <CartProvider>
      <CartView />
    </CartProvider>
  );
}

describe("CartView checkout button", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("shows an enabled Checkout link to /checkout when the cart has items", async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ lines: [line] }));

    renderCart();

    const checkout = await waitFor(() =>
      screen.getByRole("link", { name: "Checkout" })
    );
    expect(checkout).toHaveAttribute("href", "/checkout");
    expect(checkout).not.toHaveAttribute("disabled");
  });

  it("does not render a Checkout button for an empty cart", () => {
    renderCart();

    expect(screen.getByText(/Your cart is empty/)).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Checkout" })
    ).not.toBeInTheDocument();
  });
});
