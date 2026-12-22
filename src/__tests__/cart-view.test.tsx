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

describe("CartView design service", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("shows the design-service line on the cart line and summary", async () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        lines: [{ ...line, designService: true, designFee: 25 }],
      })
    );

    renderCart();

    const designLine = await screen.findByTestId("cart-line-design-service");
    expect(designLine).toHaveTextContent("+ design service $25");

    // Line total includes the fee ($19 print + $25 design).
    expect(screen.getByText("$44.00")).toBeInTheDocument();

    const summaryDesign = screen.getByTestId("summary-design-service");
    expect(summaryDesign).toHaveTextContent("Design service");
    expect(summaryDesign).toHaveTextContent("$25.00");

    // Subtotal (items) excludes the fee; HST and total are computed on the
    // taxable subtotal including it: 44 * 13% = 5.72, total 49.72.
    expect(screen.getByText("$19.00")).toBeInTheDocument();
    expect(screen.getByText("$5.72")).toBeInTheDocument();
    expect(screen.getByText("$49.72")).toBeInTheDocument();
  });

  it("shows no design-service line for a cart without it", async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ lines: [line] }));

    renderCart();

    await screen.findByTestId("cart-line");
    expect(
      screen.queryByTestId("cart-line-design-service")
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("summary-design-service")
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/design service/i)).not.toBeInTheDocument();
  });
});
