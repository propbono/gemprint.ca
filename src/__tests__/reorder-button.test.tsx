import { ReorderButton } from "@/components/account/reorder-button";
import { CartProvider, useCart } from "@/components/cart/cart-provider";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  buildReorderLines: vi.fn(),
  push: vi.fn(),
  refresh: vi.fn(),
  toast: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push, refresh: mocks.refresh }),
}));

vi.mock("@/actions/reorder", () => ({
  buildReorderLines: mocks.buildReorderLines,
}));

vi.mock("@/components/ui/use-toast", () => ({
  useToast: () => ({ toast: mocks.toast }),
  toast: mocks.toast,
}));

const template = {
  productId: 1,
  productName: "Business Cards",
  productHref: "/print-products/business-cards/business-cards-14pt-aq",
  variantId: "sku-current",
  variantName: "14pt + AQ",
  optionIds: [4],
  optionLabels: ["3.5 x 2"],
  options: { size: 4 },
  categorySlug: "business-cards",
  shippingSurcharge: 0,
  quantity: 250,
  quantitySteps: [250, 500],
  image: null,
  turnaroundLabel: null,
  designService: true,
  designFee: 25,
  printFileId: null,
  printFileName: null,
};

function CartProbe() {
  const { state, hydrated } = useCart();
  return (
    <div data-testid="cart-probe">
      {hydrated ? "ready" : "loading"}|
      {state.lines
        .map(
          (line) =>
            `${line.productName}:${line.quantity}:${line.price}:${line.designFee}:${line.quotedQuantity}:${line.printFileId ?? "none"}:${line.printFileName ?? "none"}:${line.uploadToken ? "token" : "no-token"}`
        )
        .join(",")}
    </div>
  );
}

function renderButton() {
  return render(
    <CartProvider>
      <ReorderButton orderNumber="GEM-1530" />
      <CartProbe />
    </CartProvider>
  );
}

function quoteResponse(price: number | null) {
  return {
    ok: true,
    json: async () => ({
      price,
      currency: "CAD",
      quotedAt: "2026-12-26T13:00:00.000Z",
      quantity: 250,
      onRequest: price == null,
      source: price == null ? "on-request" : "sinalite",
    }),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  mocks.buildReorderLines.mockResolvedValue({
    ok: true,
    lines: [template],
    skipped: 0,
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ReorderButton", () => {
  it("requests a fresh quote with the exact price-endpoint shape and adds the line to the cart", async () => {
    const fetchMock = vi.fn(async () => quoteResponse(42));
    vi.stubGlobal("fetch", fetchMock);
    renderButton();

    await screen.findByText(/ready\|/);
    fireEvent.click(screen.getByTestId("reorder-button"));

    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/cart"));

    expect(mocks.buildReorderLines).toHaveBeenCalledWith("GEM-1530");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe("/api/storefront/price");
    expect(init.method).toBe("POST");
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body).toEqual({
      productId: 1,
      variantId: "sku-current",
      optionIds: [4],
      quantity: 250,
    });
    expect(Object.keys(body).sort()).toEqual([
      "optionIds",
      "productId",
      "quantity",
      "variantId",
    ]);

    expect(
      await screen.findByText(/Business Cards:250:42:25:250/)
    ).toBeInTheDocument();
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Added to cart" })
    );
  });

  it("carries reused artwork printFileId and name into the cart without an upload token", async () => {
    mocks.buildReorderLines.mockResolvedValue({
      ok: true,
      lines: [
        {
          ...template,
          designService: false,
          designFee: null,
          printFileId: 42,
          printFileName: "cards.pdf",
        },
      ],
      skipped: 0,
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => quoteResponse(42))
    );
    renderButton();

    await screen.findByText(/ready\|/);
    fireEvent.click(screen.getByTestId("reorder-button"));

    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/cart"));
    expect(
      await screen.findByText(
        /Business Cards:250:42:null:250:42:cards\.pdf:no-token/
      )
    ).toBeInTheDocument();
  });

  it("keeps design-service reorder lines working without a file", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => quoteResponse(42))
    );
    renderButton();

    await screen.findByText(/ready\|/);
    fireEvent.click(screen.getByTestId("reorder-button"));

    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/cart"));
    expect(
      await screen.findByText(/Business Cards:250:42:25:250:none:none:no-token/)
    ).toBeInTheDocument();
  });

  it("skips lines that cannot be quoted and reports the skipped count", async () => {
    mocks.buildReorderLines.mockResolvedValue({
      ok: true,
      lines: [template, { ...template, productId: 2, productName: "Flyers" }],
      skipped: 1,
    });
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(quoteResponse(42))
        .mockResolvedValueOnce(quoteResponse(null))
    );
    renderButton();

    await screen.findByText(/ready\|/);
    fireEvent.click(screen.getByTestId("reorder-button"));

    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/cart"));
    const probe = await screen.findByTestId("cart-probe");
    expect(probe.textContent).toContain("Business Cards:250:42:25:250");
    expect(probe.textContent).not.toContain("Flyers");
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Added to cart",
        description: expect.stringContaining("2 unavailable and skipped"),
      })
    );
  });

  it("stays on the page and reports an error when nothing can be quoted", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => quoteResponse(null))
    );
    renderButton();

    await screen.findByText(/ready\|/);
    fireEvent.click(screen.getByTestId("reorder-button"));

    await waitFor(() =>
      expect(mocks.toast).toHaveBeenCalledWith(
        expect.objectContaining({ variant: "destructive" })
      )
    );
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it("surfaces an ownership/not-found error from the server action", async () => {
    mocks.buildReorderLines.mockResolvedValue({
      ok: false,
      error: "Order not found.",
    });
    renderButton();

    await screen.findByText(/ready\|/);
    fireEvent.click(screen.getByTestId("reorder-button"));

    await waitFor(() =>
      expect(mocks.toast).toHaveBeenCalledWith(
        expect.objectContaining({
          variant: "destructive",
          description: "Order not found.",
        })
      )
    );
    expect(mocks.push).not.toHaveBeenCalled();
  });
});
