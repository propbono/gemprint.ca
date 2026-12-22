import { CartProvider, useCart } from "@/components/cart/cart-provider";
import { ProductConfigurator } from "@/components/product-configurator/product-configurator";
import { cartTotal } from "@/lib/cart";
import type { StorefrontOptionGroup } from "@/lib/storefront";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toastMock = vi.hoisted(() => ({ toast: vi.fn() }));

vi.mock("@/components/ui/use-toast", () => ({
  useToast: () => ({ toast: toastMock.toast }),
  toast: toastMock.toast,
}));

const optionGroups: StorefrontOptionGroup[] = [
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

function CartProbe() {
  const { state } = useCart();
  const totalQuantity = state.lines.reduce((sum, l) => sum + l.quantity, 0);
  return (
    <div data-testid="cart-probe">
      {state.lines.length}:{totalQuantity}:{cartTotal(state)}
    </div>
  );
}

function renderConfigurator(props: { designFee?: number | null } = {}) {
  return render(
    <CartProvider>
      <ProductConfigurator
        productId={1}
        productName="Business Cards"
        productHref="/print-products/business-cards/business-cards"
        categorySlug="business-cards"
        sinaLiteProductId="2"
        minQuantity={250}
        maxQuantity={500}
        optionGroups={optionGroups}
        designFee={props.designFee}
      />
      <CartProbe />
    </CartProvider>
  );
}

describe("ProductConfigurator", () => {
  beforeEach(() => {
    localStorage.clear();
    toastMock.toast.mockClear();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: unknown, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body)) as {
          optionIds: number[];
          quantities: number[];
        };
        const price = body.optionIds.includes(542) ? 25 : 19;
        const tiers = (body.quantities ?? []).map((quantity) => ({
          quantity,
          price,
          onRequest: false,
          currency: "CAD",
        }));
        return {
          ok: true,
          json: async () => ({ tiers }),
        };
      })
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders a live price and updates it when an option changes", async () => {
    renderConfigurator();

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
      vi.fn(async (_input: unknown, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body)) as {
          quantities: number[];
        };
        const tiers = (body.quantities ?? []).map((quantity) => ({
          quantity,
          price: null,
          onRequest: true,
          currency: "CAD",
        }));
        return { ok: true, json: async () => ({ tiers }) };
      })
    );

    renderConfigurator();

    await screen.findByText(/Price on request/);
    expect(screen.getByTestId("add-to-cart")).toBeDisabled();
  });

  it("keeps quantity compact: a dropdown of price breaks with the tier details beside it", async () => {
    renderConfigurator();

    await screen.findByTestId("configurator-price");
    const select = screen.getByLabelText("Quantity") as HTMLSelectElement;
    expect(select.tagName).toBe("SELECT");
    expect(Array.from(select.options).map((option) => option.value)).toEqual([
      "250",
      "500",
    ]);

    // The full price-break list stays available behind a disclosure.
    expect(screen.getByText(/See all prices \(2\)/)).toBeInTheDocument();

    // The selected tier's details render next to the picker.
    expect(screen.getAllByText("$0.076/ea").length).toBeGreaterThan(0);
    expect(screen.getAllByText("$19.00").length).toBeGreaterThan(0);

    fireEvent.change(select, { target: { value: "500" } });
    await waitFor(() => {
      expect(select.value).toBe("500");
    });
    expect(screen.getAllByText("$0.038/ea").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Save 50%").length).toBeGreaterThanOrEqual(2);
  });

  it("adds a line to the cart and confirms with a toast", async () => {
    renderConfigurator();

    await screen.findByTestId("configurator-price");
    const addButton = screen.getByTestId("add-to-cart");

    fireEvent.click(addButton);
    await waitFor(() => {
      expect(screen.getByTestId("cart-probe").textContent).toBe("1:250:19");
    });
    expect(toastMock.toast).toHaveBeenCalledWith(
      expect.objectContaining({
        variant: "success",
        title: "Added to cart",
        description: "Business Cards × 250",
      })
    );

    fireEvent.click(addButton);
    await waitFor(() => {
      expect(screen.getByTestId("cart-probe").textContent).toBe("1:500:19");
    });
  });

  it("shows the category design fee on the Design it for me option", async () => {
    renderConfigurator({ designFee: 25 });
    await screen.findByTestId("configurator-price");

    const designOption = screen.getByTestId("artwork-option-design");
    expect(designOption).toHaveTextContent("Design it for me");
    expect(designOption).toHaveTextContent(
      "Our designers will create it for you"
    );
    expect(designOption).toHaveTextContent("$25");
    expect(designOption).toHaveAttribute("aria-pressed", "false");
    // The free options stay free.
    expect(screen.getByTestId("artwork-option-attach")).toHaveTextContent(
      "Free"
    );
    expect(screen.getByTestId("artwork-option-upload")).toHaveTextContent(
      "Free"
    );
  });

  it("shows the $40 and $49 fees for other categories", async () => {
    const { unmount } = renderConfigurator({ designFee: 40 });
    await screen.findByTestId("configurator-price");
    expect(screen.getByTestId("artwork-option-design")).toHaveTextContent(
      "$40"
    );
    unmount();

    renderConfigurator({ designFee: 49 });
    await screen.findByTestId("configurator-price");
    expect(screen.getByTestId("artwork-option-design")).toHaveTextContent(
      "$49"
    );
  });

  it("falls back to $49 when the category fee is missing", async () => {
    renderConfigurator();
    await screen.findByTestId("configurator-price");
    expect(screen.getByTestId("artwork-option-design")).toHaveTextContent(
      "$49"
    );
  });

  it("adds the design fee to the price panel total when Design it for me is selected", async () => {
    renderConfigurator({ designFee: 25 });
    const initial = await screen.findByTestId("configurator-price");
    expect(initial.textContent).toBe("$19.00 CAD");
    expect(screen.queryByTestId("design-service-line")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("artwork-option-design"));

    expect(screen.getByTestId("artwork-option-design")).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    expect(screen.getByTestId("design-service-line")).toHaveTextContent(
      "Design service"
    );
    expect(screen.getByTestId("design-service-line")).toHaveTextContent("+$25");
    expect(screen.getByTestId("configurator-price").textContent).toBe(
      "$44.00 CAD"
    );

    // Switching back to a free artwork option removes the fee again.
    fireEvent.click(screen.getByTestId("artwork-option-attach"));
    expect(screen.getByTestId("configurator-price").textContent).toBe(
      "$19.00 CAD"
    );
    expect(screen.queryByTestId("design-service-line")).not.toBeInTheDocument();
  });

  it("carries the design-service choice and fee onto the cart line", async () => {
    renderConfigurator({ designFee: 25 });
    await screen.findByTestId("configurator-price");

    fireEvent.click(screen.getByTestId("artwork-option-design"));
    fireEvent.click(screen.getByTestId("add-to-cart"));

    await waitFor(() => {
      expect(screen.getByTestId("cart-probe").textContent).toBe("1:250:44");
    });
  });

  it("keeps lines with and without design service distinct in the cart", async () => {
    renderConfigurator({ designFee: 25 });
    await screen.findByTestId("configurator-price");

    // Same selection without design first, then with design.
    fireEvent.click(screen.getByTestId("artwork-option-design"));
    fireEvent.click(screen.getByTestId("add-to-cart"));
    await waitFor(() => {
      expect(screen.getByTestId("cart-probe").textContent).toBe("1:250:44");
    });

    fireEvent.click(screen.getByTestId("artwork-option-attach"));
    fireEvent.click(screen.getByTestId("add-to-cart"));
    await waitFor(() => {
      expect(screen.getByTestId("cart-probe").textContent).toBe("2:500:63");
    });
  });

  it("shows a pending state on the add-to-cart button before confirming", async () => {
    renderConfigurator();

    await screen.findByTestId("configurator-price");
    const addButton = screen.getByTestId("add-to-cart");

    fireEvent.click(addButton);

    expect(addButton).toBeDisabled();
    expect(addButton).toHaveAttribute("aria-busy", "true");
    expect(addButton).toHaveTextContent("Adding");

    await waitFor(() => {
      expect(screen.getByTestId("cart-probe").textContent).toBe("1:250:19");
    });
    expect(addButton).toHaveTextContent("Add to cart");
    expect(addButton).toBeEnabled();
  });

  it("guards against double-clicks while an add is pending", async () => {
    renderConfigurator();

    await screen.findByTestId("configurator-price");
    const addButton = screen.getByTestId("add-to-cart");

    fireEvent.click(addButton);
    fireEvent.click(addButton);

    await waitFor(() => {
      expect(screen.getByTestId("cart-probe").textContent).toBe("1:250:19");
    });
  });
});
