import { CartProvider } from "@/components/cart/cart-provider";
import { CartView } from "@/components/cart/cart-view";
import { MAX_UPLOAD_BYTES } from "@/lib/uploads";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

function renderCart(paymentMethodsSummary?: string | null) {
  return render(
    <CartProvider>
      <CartView paymentMethodsSummary={paymentMethodsSummary} />
    </CartProvider>
  );
}

describe("CartView checkout button", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows an enabled Checkout link to /checkout when every line has artwork", async () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        lines: [
          { ...line, printFileId: 42, printFileName: "art.pdf" },
          {
            ...line,
            id: "line-design",
            optionIds: [7],
            designService: true,
          },
          {
            ...line,
            id: "line-too-large",
            optionIds: [8],
            artworkEmailRequired: true,
          },
        ],
      })
    );

    renderCart();

    const checkout = await waitFor(() =>
      screen.getByRole("link", { name: "Checkout" })
    );
    expect(checkout).toHaveAttribute("href", "/checkout");
    expect(checkout).not.toHaveAttribute("disabled");
    expect(screen.getByText("File attached · art.pdf")).toBeInTheDocument();
  });

  it("blocks checkout with accessible messaging when a line lacks artwork", async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ lines: [line] }));

    renderCart();

    await screen.findByTestId("cart-line");
    expect(
      screen.queryByRole("link", { name: "Checkout" })
    ).not.toBeInTheDocument();
    const checkout = screen.getByRole("button", { name: "Checkout" });
    expect(checkout).toBeDisabled();
    expect(checkout).toHaveAttribute("aria-disabled", "true");
    expect(checkout).toHaveAttribute(
      "aria-describedby",
      "checkout-artwork-requirement"
    );
    expect(screen.getByTestId("cart-line-artwork-required")).toHaveTextContent(
      "Attach artwork to every item before checkout"
    );
    expect(
      document.getElementById("checkout-artwork-requirement")
    ).toHaveTextContent("Attach artwork to every item before checkout");
  });

  it("offers email-after-ordering instructions for a file over 64 MB without uploading", async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ lines: [line] }));
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    renderCart();

    await screen.findByTestId("cart-line");
    const input = screen.getByLabelText("Upload print-ready PDF");
    const bigFile = new File(["pdf"], "huge-artwork.pdf", {
      type: "application/pdf",
    });
    Object.defineProperty(bigFile, "size", {
      value: MAX_UPLOAD_BYTES + 1,
    });
    fireEvent.change(input, { target: { files: [bigFile] } });

    const instructions = await screen.findByTestId(
      "artwork-too-large-instructions"
    );
    expect(instructions).toHaveTextContent("64 MB");
    expect(instructions).toHaveTextContent("orders@gemprint.ca");
    expect(instructions).toHaveTextContent("order number");
    expect(fetchMock).not.toHaveBeenCalled();

    // The marker satisfies the gate and the line stays visibly flagged.
    const checkout = await screen.findByRole("link", { name: "Checkout" });
    expect(checkout).toHaveAttribute("href", "/checkout");
    expect(
      screen.getByText("Artwork over 64 MB — email after ordering")
    ).toBeInTheDocument();
  });

  it("does not render a Checkout button for an empty cart", () => {
    renderCart();

    expect(screen.getByText(/Your cart is empty/)).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Checkout" })
    ).not.toBeInTheDocument();
  });
});

describe("CartView payment-method summary", () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ lines: [line] }));
  });

  it("shows PayPal in the subtitle when it is an enabled rail", async () => {
    renderCart("card via Stripe, PayPal, or Interac e-Transfer");
    expect(
      await screen.findByText(
        "Pay by card via Stripe, PayPal, or Interac e-Transfer"
      )
    ).toBeInTheDocument();
  });

  it("omits PayPal from the subtitle when it is not enabled", async () => {
    renderCart("card via Stripe or Interac e-Transfer");
    expect(
      await screen.findByText("Pay by card via Stripe or Interac e-Transfer")
    ).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/paypal/i);
  });

  it("keeps the historical fallback when no summary prop is passed", async () => {
    renderCart();
    expect(
      await screen.findByText("Pay by card via Stripe or Interac e-Transfer")
    ).toBeInTheDocument();
  });

  it("shows the no-rails fallback sentence without a Pay by prefix", async () => {
    renderCart(null);
    expect(
      await screen.findByText("Payment options are shown at checkout")
    ).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/Pay by Payment options/i);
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
