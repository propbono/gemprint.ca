import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  AdminPriceRowInput,
  AdminViewProduct,
} from "@/lib/prices/admin-price-view";
import { ProductPricesPanel } from "./ProductPricesPanel";

const PRODUCT: AdminViewProduct = {
  id: 7,
  name: "Business Cards",
  active: true,
  markup: 2.5,
  minQuantity: 100,
  maxQuantity: 250,
  optionGroups: [
    {
      group: "size",
      label: "Size",
      values: [{ optionId: 10, value: "3.5 x 2" }],
    },
    {
      group: "sides",
      label: "Sides",
      values: [
        { optionId: 30, value: "Front only" },
        { optionId: 31, value: "Both sides" },
      ],
    },
    {
      group: "qty",
      label: "Quantity",
      values: [
        { optionId: 20, value: "100" },
        { optionId: 21, value: "250" },
      ],
    },
  ],
};

function makeRows(): AdminPriceRowInput[] {
  return [
    {
      id: 11,
      key: "10-30-20",
      optionIds: [10, 30, 20],
      optionLabels: [
        { group: "size", label: "Size", optionId: 10, value: "3.5 x 2" },
        { group: "sides", label: "Sides", optionId: 30, value: "Front only" },
        { group: "qty", label: "Quantity", optionId: 20, value: "100" },
      ],
      displayLabel: "Size: 3.5 x 2, Sides: Front only, Quantity: 100",
      basePrice: 20,
      markupOverride: null,
      priceOverride: null,
      fetchedAt: "2027-01-02T00:00:00.000Z",
    },
    {
      id: 12,
      key: "10-30-21",
      optionIds: [10, 30, 21],
      optionLabels: [
        { group: "size", label: "Size", optionId: 10, value: "3.5 x 2" },
        { group: "sides", label: "Sides", optionId: 30, value: "Front only" },
        { group: "qty", label: "Quantity", optionId: 21, value: "250" },
      ],
      displayLabel: "Size: 3.5 x 2, Sides: Front only, Quantity: 250",
      basePrice: 30,
      markupOverride: null,
      priceOverride: null,
      fetchedAt: "2027-01-02T00:00:00.000Z",
    },
  ];
}

type MockResult = { status?: number; body: unknown };

function mockFetch(
  handler: (url: string, body: Record<string, unknown>) => MockResult
) {
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = init?.body
        ? (JSON.parse(String(init.body)) as Record<string, unknown>)
        : {};
      const result = handler(url, body);
      const status = result.status ?? 200;
      return {
        ok: status >= 200 && status < 300,
        status,
        json: async () => result.body,
      } as Response;
    }
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ProductPricesPanel", () => {
  it("renders stored combinations with labels, base, markup, our price and effective markup", () => {
    render(
      <ProductPricesPanel
        product={PRODUCT}
        initialRows={makeRows()}
        defaultMarkup={1.6}
      />
    );

    expect(screen.getByText(/General markup:/)).toHaveTextContent(
      "General markup: 2.5× (product markup)"
    );

    const row = screen.getByTestId("price-row-11");
    expect(
      within(row).getByText("Size: 3.5 x 2, Sides: Front only, Quantity: 100")
    ).toBeInTheDocument();
    expect(within(row).getByText("$20.00")).toBeInTheDocument();
    expect(within(row).getByText("2.5× (product)")).toBeInTheDocument();
    expect(within(row).getByText("$50.00")).toBeInTheDocument();
    expect(within(row).getByText("2.5×")).toBeInTheDocument();

    const second = screen.getByTestId("price-row-12");
    expect(within(second).getByText("$75.00")).toBeInTheDocument();
  });

  it("sets a manual price on a row and resets it back to general markup", async () => {
    const fetchMock = mockFetch((url, body) => {
      if (url.endsWith("/product-prices/price-setup")) {
        const baseRow = makeRows().find((r) => r.id === body.rowId);
        if (body.mode === "manual") {
          return {
            body: {
              ok: true,
              row: {
                ...baseRow,
                markupOverride: null,
                priceOverride: body.price,
              },
            },
          };
        }
        return {
          body: {
            ok: true,
            row: { ...baseRow, markupOverride: null, priceOverride: null },
          },
        };
      }
      throw new Error(`unexpected fetch ${url}`);
    });

    render(
      <ProductPricesPanel
        product={PRODUCT}
        initialRows={makeRows()}
        defaultMarkup={1.6}
      />
    );

    const label = "Size: 3.5 x 2, Sides: Front only, Quantity: 100";
    const row = screen.getByTestId("price-row-11");
    fireEvent.change(within(row).getByLabelText(`Price setup for ${label}`), {
      target: { value: "manual" },
    });
    fireEvent.change(within(row).getByLabelText(`Manual price for ${label}`), {
      target: { value: "60" },
    });
    fireEvent.click(within(row).getByRole("button", { name: "Apply" }));

    await waitFor(() => {
      expect(within(row).getByText("$60.00")).toBeInTheDocument();
    });
    expect(within(row).getByText("3×")).toBeInTheDocument();
    expect(within(row).getAllByText("Manual price").length).toBeGreaterThan(0);
    expect(within(row).getByLabelText(`Price setup for ${label}`)).toHaveValue(
      "manual"
    );
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/product-prices/price-setup",
      expect.objectContaining({
        method: "POST",
        credentials: "same-origin",
        body: JSON.stringify({ rowId: 11, mode: "manual", price: 60 }),
      })
    );

    const refreshedRow = screen.getByTestId("price-row-11");
    fireEvent.click(
      within(refreshedRow).getByRole("button", {
        name: `Reset price setup for ${label}`,
      })
    );

    await waitFor(() => {
      expect(
        within(screen.getByTestId("price-row-11")).getByText("$50.00")
      ).toBeInTheDocument();
    });
    expect(
      within(screen.getByTestId("price-row-11")).getByText("2.5× (product)")
    ).toBeInTheDocument();
    expect(fetchMock).toHaveBeenLastCalledWith(
      "/api/product-prices/price-setup",
      expect.objectContaining({
        body: JSON.stringify({ rowId: 11, mode: "default" }),
      })
    );
  });

  it("previews and bulk-applies a price setup by option-value filter", async () => {
    const fetchMock = mockFetch((url, body) => {
      if (url.endsWith("/product-prices/apply-price-setup")) {
        const updated = makeRows().find((r) => r.id === 12);
        return {
          body: {
            ok: true,
            count: 1,
            rows: [{ ...updated, markupOverride: body.markup }],
          },
        };
      }
      throw new Error(`unexpected fetch ${url}`);
    });

    render(
      <ProductPricesPanel
        product={PRODUCT}
        initialRows={makeRows()}
        defaultMarkup={1.6}
      />
    );

    expect(
      screen.getByRole("button", { name: "Apply to 0 rows" })
    ).toBeDisabled();

    fireEvent.click(screen.getByLabelText("Filter Quantity: 250"));
    fireEvent.change(screen.getByLabelText("Bulk markup"), {
      target: { value: "3" },
    });

    const preview = screen.getByTestId("bulk-preview");
    expect(
      within(preview).getByText(/Preview: 1 matching row/)
    ).toBeInTheDocument();
    expect(within(preview).getByText("$75.00")).toBeInTheDocument();
    expect(within(preview).getByText("$90.00")).toBeInTheDocument();
    expect(within(preview).getByText("2.5×")).toBeInTheDocument();
    expect(within(preview).getByText("3×")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Apply to 1 row" }));

    await waitFor(() => {
      expect(
        within(screen.getByTestId("price-row-12")).getByText("$90.00")
      ).toBeInTheDocument();
    });
    expect(
      within(screen.getByTestId("price-row-12")).getByText("3× (per-row)")
    ).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/product-prices/apply-price-setup",
      expect.objectContaining({
        body: JSON.stringify({
          productId: 7,
          filter: { qty: [21] },
          mode: "markup",
          markup: 3,
        }),
      })
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "Applied price setup to 1 row."
    );
  });

  it("checks and quotes a combination through the operator quote endpoint, then reloads rows", async () => {
    const newRow: AdminPriceRowInput = {
      id: 14,
      key: "10-31-20",
      optionIds: [10, 31, 20],
      optionLabels: [
        { group: "size", label: "Size", optionId: 10, value: "3.5 x 2" },
        { group: "sides", label: "Sides", optionId: 31, value: "Both sides" },
        { group: "qty", label: "Quantity", optionId: 20, value: "100" },
      ],
      displayLabel: "Size: 3.5 x 2, Sides: Both sides, Quantity: 100",
      basePrice: 36,
      markupOverride: null,
      priceOverride: null,
      fetchedAt: "2027-01-02T00:00:00.000Z",
    };
    const fetchMock = mockFetch((url) => {
      if (url.endsWith("/orders/quote-item")) {
        return {
          body: { ok: true, lineTotal: 90, unitPrice: 0.9 },
        };
      }
      if (url.endsWith("/product-prices/product-rows")) {
        return {
          body: { ok: true, rows: [...makeRows(), newRow] },
        };
      }
      throw new Error(`unexpected fetch ${url}`);
    });

    render(
      <ProductPricesPanel
        product={PRODUCT}
        initialRows={makeRows()}
        defaultMarkup={1.6}
      />
    );

    fireEvent.change(screen.getByLabelText("Sides"), {
      target: { value: "31" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Check price" }));

    await waitFor(() => {
      expect(screen.getByTestId("price-row-14")).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/orders/quote-item",
      expect.objectContaining({
        body: JSON.stringify({
          productId: 7,
          optionIds: [10, 31],
          quantity: 100,
        }),
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/product-prices/product-rows",
      expect.objectContaining({
        body: JSON.stringify({ productId: 7 }),
      })
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "Quoted retail price $90.00 (unit $0.90)."
    );
    expect(
      within(screen.getByTestId("price-row-14")).getByText(
        "Size: 3.5 x 2, Sides: Both sides, Quantity: 100"
      )
    ).toBeInTheDocument();
  });

  it("shows the quote validation error without calling the endpoint for an incomplete combination", async () => {
    const fetchMock = mockFetch(() => {
      throw new Error("should not fetch");
    });
    render(
      <ProductPricesPanel
        product={PRODUCT}
        initialRows={makeRows()}
        defaultMarkup={1.6}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Check price" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/choose sides/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
