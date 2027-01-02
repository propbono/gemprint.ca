import type {
  AdminPriceRowInput,
  AdminViewProduct,
} from "@/lib/prices/admin-price-view";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProductPricesPanel } from "./ProductPricesPanel";

const PRODUCT: AdminViewProduct = {
  id: 7,
  name: "Business Cards",
  active: true,
  markup: 2.5,
  minQuantity: 100,
  maxQuantity: 500,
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
      group: "coating",
      label: "Coating",
      values: [{ optionId: 40, value: "AQ" }],
    },
    {
      group: "turnaround",
      label: "Turnaround",
      values: [{ optionId: 50, value: "Standard" }],
    },
    {
      group: "qty",
      label: "Quantity",
      values: [
        { optionId: 20, value: "100" },
        { optionId: 21, value: "250" },
        { optionId: 22, value: "500" },
      ],
    },
  ],
};

const FRONT_IDS = [10, 30, 40, 50];
const BOTH_IDS = [10, 31, 40, 50];

function labelsFor(optionIds: number[], qtyLabel: string) {
  return [
    { group: "size", label: "Size", optionId: 10, value: "3.5 x 2" },
    { group: "sides", label: "Sides", optionId: 30, value: "Front only" },
    { group: "coating", label: "Coating", optionId: 40, value: "AQ" },
    {
      group: "turnaround",
      label: "Turnaround",
      optionId: 50,
      value: "Standard",
    },
    { group: "qty", label: "Quantity", optionId: 20, value: qtyLabel },
  ].map((label) =>
    label.group === "qty"
      ? {
          ...label,
          optionId: optionIds[optionIds.length - 1],
          value: qtyLabel,
        }
      : label
  );
}

function makeRows(): AdminPriceRowInput[] {
  return [
    {
      id: 11,
      key: "10-30-40-50-20",
      optionIds: [...FRONT_IDS, 20],
      optionLabels: labelsFor([...FRONT_IDS, 20], "100"),
      displayLabel:
        "Size: 3.5 x 2, Sides: Front only, Coating: AQ, Turnaround: Standard, Quantity: 100",
      basePrice: 18.6,
      markupOverride: null,
      priceOverride: null,
      fetchedAt: "2027-01-02T00:00:00.000Z",
    },
    {
      id: 12,
      key: "10-30-40-50-21",
      optionIds: [...FRONT_IDS, 21],
      optionLabels: labelsFor([...FRONT_IDS, 21], "250"),
      displayLabel:
        "Size: 3.5 x 2, Sides: Front only, Coating: AQ, Turnaround: Standard, Quantity: 250",
      basePrice: 28.4,
      markupOverride: 1.9,
      priceOverride: null,
      fetchedAt: "2027-01-02T00:00:00.000Z",
    },
    {
      id: 13,
      key: "10-30-40-50-22",
      optionIds: [...FRONT_IDS, 22],
      optionLabels: labelsFor([...FRONT_IDS, 22], "500"),
      displayLabel:
        "Size: 3.5 x 2, Sides: Front only, Coating: AQ, Turnaround: Standard, Quantity: 500",
      basePrice: 44.8,
      markupOverride: null,
      priceOverride: 99,
      fetchedAt: "2027-01-02T00:00:00.000Z",
    },
    {
      id: 21,
      key: "10-31-40-50-20",
      optionIds: [...BOTH_IDS, 20],
      optionLabels: labelsFor([...BOTH_IDS, 20], "100"),
      displayLabel:
        "Size: 3.5 x 2, Sides: Both sides, Coating: AQ, Turnaround: Standard, Quantity: 100",
      basePrice: 23.2,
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

function renderPanel(rows: AdminPriceRowInput[] = makeRows()) {
  render(
    <ProductPricesPanel
      product={PRODUCT}
      initialRows={rows}
      defaultMarkup={1.6}
    />
  );
  fireEvent.click(screen.getByRole("button", { name: "Expand all" }));
}

function rowById(id: string | number) {
  return screen.getByTestId(`price-row-${id}`);
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ProductPricesPanel grouped Prices view", () => {
  it("groups rows by option combination, labels every option, and lists quantity tiers", () => {
    renderPanel();

    expect(screen.getByText(/General markup:/)).toHaveTextContent(
      "General markup: 2.5× (product markup)"
    );

    const frontGroup = screen.getByTestId("price-group-10-30-40-50");
    expect(
      within(frontGroup).getByText(
        "Size: 3.5 x 2 · Sides: Front only · Coating: AQ · Turnaround: Standard"
      )
    ).toBeInTheDocument();
    expect(within(frontGroup).getByText("3 quantities")).toBeInTheDocument();
    expect(within(frontGroup).getByText("1 row markup")).toBeInTheDocument();
    expect(within(frontGroup).getByText("1 manual price")).toBeInTheDocument();

    const bothGroup = screen.getByTestId("price-group-10-31-40-50");
    expect(
      within(bothGroup).getByText(
        "Size: 3.5 x 2 · Sides: Both sides · Coating: AQ · Turnaround: Standard"
      )
    ).toBeInTheDocument();
    expect(within(bothGroup).getByText("2 not quoted")).toBeInTheDocument();

    // Default-markup stored row
    const row100 = rowById("stored:11");
    expect(within(row100).getByText("$18.60")).toBeInTheDocument();
    expect(within(row100).getByText("2.5×")).toBeInTheDocument();
    expect(within(row100).getByText("(default)")).toBeInTheDocument();
    expect(within(row100).getByText("effective 2.5269×")).toBeInTheDocument();
    expect(within(row100).getByText("$47.00")).toBeInTheDocument();
    expect(within(row100).getByLabelText("New markup for 100")).toHaveValue(
      null
    );
    expect(
      within(row100).getByRole("button", { name: "Reset" })
    ).toBeDisabled();
    expect(within(row100).getByRole("button", { name: "Apply" })).toBeEnabled();

    // Per-row markup stored row
    const row250 = rowById("stored:12");
    expect(within(row250).getByText("$28.40")).toBeInTheDocument();
    expect(within(row250).getByText("1.9×")).toBeInTheDocument();
    expect(within(row250).getByText("(row)")).toBeInTheDocument();
    expect(within(row250).getByText("effective 1.9014×")).toBeInTheDocument();
    expect(within(row250).getByText("$54.00")).toBeInTheDocument();
    expect(within(row250).getByLabelText("New markup for 250")).toHaveValue(
      1.9
    );
    expect(within(row250).getByLabelText("New price for 250")).toHaveValue(54);

    // Manual price stored row
    const row500 = rowById("stored:13");
    expect(within(row500).getByText("$44.80")).toBeInTheDocument();
    expect(within(row500).getByText("Manual price")).toBeInTheDocument();
    expect(within(row500).getByText("effective 2.2098×")).toBeInTheDocument();
    expect(within(row500).getByText("$99.00")).toBeInTheDocument();
    expect(within(row500).getByLabelText("New price for 500")).toHaveValue(99);

    // Never-quoted quantity tier in the Both sides group
    const unquoted = rowById("unquoted:10-21-31-40-50");
    expect(within(unquoted).getByText("Not quoted yet")).toBeInTheDocument();
    expect(within(unquoted).getAllByText("—").length).toBeGreaterThanOrEqual(2);
    expect(within(unquoted).getByText("effective —")).toBeInTheDocument();
    expect(
      within(unquoted).getByRole("button", { name: "Sync & populate" })
    ).toBeEnabled();
    expect(
      within(unquoted).getByRole("button", { name: "Reset" })
    ).toBeDisabled();
    expect(
      within(unquoted).getByRole("button", { name: "Apply" })
    ).toBeDisabled();
    expect(
      within(unquoted).getByLabelText("New markup for 250")
    ).toBeDisabled();
    expect(within(unquoted).getByLabelText("New price for 250")).toBeDisabled();
  });

  it("recalculates price from new markup and applies a per-row markup", async () => {
    const fetchMock = mockFetch((url, body) => {
      if (url.endsWith("/product-prices/price-setup")) {
        const baseRow = makeRows().find((r) => r.id === body.rowId);
        return {
          body: {
            ok: true,
            row: {
              ...baseRow,
              markupOverride: body.markup,
              priceOverride: null,
            },
          },
        };
      }
      throw new Error(`unexpected fetch ${url}`);
    });
    renderPanel();

    const row = rowById("stored:11");
    const markupInput = within(row).getByLabelText("New markup for 100");
    const priceInput = within(row).getByLabelText("New price for 100");
    fireEvent.change(markupInput, { target: { value: "3" } });

    expect(priceInput).toHaveValue(56);
    expect(within(row).getByText("$56.00")).toBeInTheDocument();
    expect(within(row).getByText("3×")).toBeInTheDocument();
    expect(within(row).getByText("(unsaved row)")).toBeInTheDocument();
    expect(within(row).getByText("unsaved")).toBeInTheDocument();

    fireEvent.click(within(row).getByRole("button", { name: "Apply" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/product-prices/price-setup",
        expect.objectContaining({
          body: JSON.stringify({ rowId: 11, mode: "markup", markup: 3 }),
        })
      );
    });
    await waitFor(() => {
      const updated = rowById("stored:11");
      expect(within(updated).getByText("$56.00")).toBeInTheDocument();
      expect(within(updated).getByText("(row)")).toBeInTheDocument();
      expect(within(updated).getByLabelText("New markup for 100")).toHaveValue(
        3
      );
      expect(within(updated).getByLabelText("New price for 100")).toHaveValue(
        56
      );
    });
    expect(screen.getByRole("status")).toHaveTextContent("Price setup saved.");
  });

  it("recalculates markup from new price and applies a manual price", async () => {
    const fetchMock = mockFetch((url, body) => {
      if (url.endsWith("/product-prices/price-setup")) {
        const baseRow = makeRows().find((r) => r.id === body.rowId);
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
      throw new Error(`unexpected fetch ${url}`);
    });
    renderPanel();

    const row = rowById("stored:11");
    fireEvent.change(within(row).getByLabelText("New price for 100"), {
      target: { value: "60" },
    });

    expect(within(row).getByLabelText("New markup for 100")).toHaveValue(
      3.2258
    );
    expect(within(row).getByText("$60.00")).toBeInTheDocument();
    expect(within(row).getByText("Manual price")).toBeInTheDocument();
    expect(within(row).getByText("(unsaved)")).toBeInTheDocument();

    fireEvent.click(within(row).getByRole("button", { name: "Apply" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/product-prices/price-setup",
        expect.objectContaining({
          body: JSON.stringify({ rowId: 11, mode: "manual", price: 60 }),
        })
      );
    });
    await waitFor(() => {
      const updated = rowById("stored:11");
      expect(within(updated).getByText("Manual price")).toBeInTheDocument();
      expect(within(updated).getByText("$60.00")).toBeInTheDocument();
      expect(
        within(updated).getByText("effective 3.2258×")
      ).toBeInTheDocument();
      expect(within(updated).getByLabelText("New price for 100")).toHaveValue(
        60
      );
    });
  });

  it("resets a row back to the general markup", async () => {
    const fetchMock = mockFetch((url, body) => {
      if (url.endsWith("/product-prices/price-setup")) {
        const baseRow = makeRows().find((r) => r.id === body.rowId);
        return {
          body: {
            ok: true,
            row: { ...baseRow, markupOverride: null, priceOverride: null },
          },
        };
      }
      throw new Error(`unexpected fetch ${url}`);
    });
    renderPanel();

    const row = rowById("stored:12");
    fireEvent.click(within(row).getByRole("button", { name: "Reset" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/product-prices/price-setup",
        expect.objectContaining({
          body: JSON.stringify({ rowId: 12, mode: "default" }),
        })
      );
    });
    await waitFor(() => {
      const updated = rowById("stored:12");
      expect(within(updated).getByText("2.5×")).toBeInTheDocument();
      expect(within(updated).getByText("(default)")).toBeInTheDocument();
      expect(within(updated).getByText("$71.00")).toBeInTheDocument();
      expect(within(updated).getByText("effective 2.5×")).toBeInTheDocument();
      expect(within(updated).getByLabelText("New markup for 250")).toHaveValue(
        null
      );
      expect(
        within(updated).getByRole("button", { name: "Reset" })
      ).toBeDisabled();
    });
    expect(screen.getByRole("status")).toHaveTextContent(
      "Reset to the general markup."
    );
  });

  it("syncs a stored row, recalculates our price, and shows base changes on manual rows", async () => {
    const fetchMock = mockFetch((url, body) => {
      if (url.endsWith("/product-prices/sync-current")) {
        if (body.id === 11) {
          return {
            body: {
              ok: true,
              basePrice: 20,
              fetchedAt: "2027-01-03T00:00:00.000Z",
              priceOverride: null,
              markupOverride: null,
            },
          };
        }
        return {
          body: {
            ok: true,
            basePrice: 46.2,
            fetchedAt: "2027-01-03T00:00:00.000Z",
            priceOverride: 99,
            markupOverride: null,
          },
        };
      }
      throw new Error(`unexpected fetch ${url}`);
    });
    renderPanel();

    const defaultRow = rowById("stored:11");
    fireEvent.click(
      within(defaultRow).getByRole("button", { name: "Sync from SinaLite" })
    );

    await waitFor(() => {
      const updated = rowById("stored:11");
      expect(within(updated).getByText("$20.00")).toBeInTheDocument();
      expect(within(updated).getByText("was $18.60")).toBeInTheDocument();
      expect(within(updated).getByText("$50.00")).toBeInTheDocument();
      expect(within(updated).getByText("effective 2.5×")).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/product-prices/sync-current",
      expect.objectContaining({ body: JSON.stringify({ id: 11 }) })
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "SinaLite base updated $18.60 → $20.00; our price recalculated."
    );

    const manualRow = rowById("stored:13");
    fireEvent.click(
      within(manualRow).getByRole("button", { name: "Sync from SinaLite" })
    );

    await waitFor(() => {
      const updated = rowById("stored:13");
      expect(within(updated).getByText("$46.20")).toBeInTheDocument();
      expect(within(updated).getByText("was $44.80")).toBeInTheDocument();
      expect(within(updated).getByText("$99.00")).toBeInTheDocument();
      expect(within(updated).getByText("Manual price")).toBeInTheDocument();
      expect(
        within(updated).getByText("effective 2.1429×")
      ).toBeInTheDocument();
    });
    expect(screen.getByRole("status")).toHaveTextContent(
      "SinaLite base updated $44.80 → $46.20; manual price kept at $99.00 — effective markup recalculated 2.2098× → 2.1429×."
    );
  });

  it("preserves unsaved row drafts across sync and rebases the linked field", async () => {
    mockFetch((url, body) => {
      if (url.endsWith("/product-prices/sync-current")) {
        if (body.id === 11) {
          return {
            body: {
              ok: true,
              basePrice: 20,
              fetchedAt: "2027-01-03T00:00:00.000Z",
              priceOverride: null,
              markupOverride: null,
            },
          };
        }
        if (body.id === 12) {
          return {
            body: {
              ok: true,
              basePrice: 28.4,
              fetchedAt: "2027-01-03T00:00:00.000Z",
              priceOverride: null,
              markupOverride: 1.9,
            },
          };
        }
        return {
          body: {
            ok: true,
            basePrice: 46.2,
            fetchedAt: "2027-01-03T00:00:00.000Z",
            priceOverride: 99,
            markupOverride: null,
          },
        };
      }
      throw new Error(`unexpected fetch ${url}`);
    });
    renderPanel();

    const markupRow = rowById("stored:11");
    fireEvent.change(within(markupRow).getByLabelText("New markup for 100"), {
      target: { value: "3" },
    });
    expect(within(markupRow).getByLabelText("New price for 100")).toHaveValue(
      56
    );
    fireEvent.click(
      within(markupRow).getByRole("button", { name: "Sync from SinaLite" })
    );
    await waitFor(() => {
      const updated = rowById("stored:11");
      expect(within(updated).getByText("$20.00")).toBeInTheDocument();
      expect(within(updated).getByLabelText("New markup for 100")).toHaveValue(
        3
      );
      expect(within(updated).getByLabelText("New price for 100")).toHaveValue(
        60
      );
      expect(within(updated).getByText("$60.00")).toBeInTheDocument();
      expect(within(updated).getByText("unsaved")).toBeInTheDocument();
    });

    const unchangedRow = rowById("stored:12");
    fireEvent.change(
      within(unchangedRow).getByLabelText("New markup for 250"),
      { target: { value: "3" } }
    );
    fireEvent.click(
      within(unchangedRow).getByRole("button", { name: "Sync from SinaLite" })
    );
    await waitFor(() => {
      const updated = rowById("stored:12");
      expect(within(updated).getByLabelText("New markup for 250")).toHaveValue(
        3
      );
      expect(within(updated).getByLabelText("New price for 250")).toHaveValue(
        85
      );
      expect(within(updated).getByText("unsaved")).toBeInTheDocument();
    });

    const priceRow = rowById("stored:13");
    fireEvent.change(within(priceRow).getByLabelText("New price for 500"), {
      target: { value: "100" },
    });
    expect(within(priceRow).getByLabelText("New markup for 500")).toHaveValue(
      2.2321
    );
    fireEvent.click(
      within(priceRow).getByRole("button", { name: "Sync from SinaLite" })
    );
    await waitFor(() => {
      const updated = rowById("stored:13");
      expect(within(updated).getByText("$46.20")).toBeInTheDocument();
      expect(within(updated).getByLabelText("New markup for 500")).toHaveValue(
        2.1645
      );
      expect(within(updated).getByLabelText("New price for 500")).toHaveValue(
        100
      );
      expect(within(updated).getByText("unsaved")).toBeInTheDocument();
    });
  });

  it("syncs and populates a never-quoted tier through the operator quote endpoint", async () => {
    const newRow: AdminPriceRowInput = {
      id: 31,
      key: "10-31-40-50-21",
      optionIds: [...BOTH_IDS, 21],
      optionLabels: labelsFor([...BOTH_IDS, 21], "250"),
      displayLabel:
        "Size: 3.5 x 2, Sides: Both sides, Coating: AQ, Turnaround: Standard, Quantity: 250",
      basePrice: 23.2,
      markupOverride: null,
      priceOverride: null,
      fetchedAt: "2027-01-03T00:00:00.000Z",
    };
    const fetchMock = mockFetch((url, body) => {
      if (url.endsWith("/orders/quote-item")) {
        return { body: { ok: true, lineTotal: 58, unitPrice: 0.58 } };
      }
      if (url.endsWith("/product-prices/product-rows")) {
        return { body: { ok: true, rows: [...makeRows(), newRow] } };
      }
      throw new Error(`unexpected fetch ${url} ${JSON.stringify(body)}`);
    });
    renderPanel();

    const unquoted = rowById("unquoted:10-21-31-40-50");
    fireEvent.click(
      within(unquoted).getByRole("button", { name: "Sync & populate" })
    );

    await waitFor(() => {
      expect(rowById("stored:31")).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/orders/quote-item",
      expect.objectContaining({
        body: JSON.stringify({
          productId: 7,
          optionIds: BOTH_IDS,
          quantity: 250,
        }),
      })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/product-prices/product-rows",
      expect.objectContaining({
        body: JSON.stringify({ productId: 7 }),
      })
    );
    const populated = rowById("stored:31");
    expect(within(populated).getByText("$23.20")).toBeInTheDocument();
    expect(within(populated).getByText("$58.00")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Synced SinaLite price and populated our price ($58.00)."
    );
  });

  it("clears stale draft state after resetting a default row to the same setup", async () => {
    const fetchMock = mockFetch((url, body) => {
      if (url.endsWith("/product-prices/price-setup")) {
        const baseRow = makeRows().find((r) => r.id === body.rowId);
        return {
          body: {
            ok: true,
            row: { ...baseRow, markupOverride: null, priceOverride: null },
          },
        };
      }
      throw new Error(`unexpected fetch ${url}`);
    });
    renderPanel();

    const row = rowById("stored:11");
    fireEvent.change(within(row).getByLabelText("New markup for 100"), {
      target: { value: "3" },
    });
    expect(within(row).getByText("unsaved")).toBeInTheDocument();

    fireEvent.click(within(row).getByRole("button", { name: "Reset" }));

    await waitFor(() => {
      const updated = rowById("stored:11");
      expect(within(updated).getByLabelText("New markup for 100")).toHaveValue(
        null
      );
      expect(within(updated).getByLabelText("New price for 100")).toHaveValue(
        null
      );
      expect(within(updated).queryByText("unsaved")).not.toBeInTheDocument();
    });

    fireEvent.click(
      within(rowById("stored:11")).getByRole("button", { name: "Apply" })
    );
    await waitFor(() => {
      expect(fetchMock).toHaveBeenLastCalledWith(
        "/api/product-prices/price-setup",
        expect.objectContaining({
          body: JSON.stringify({ rowId: 11, mode: "default" }),
        })
      );
    });
  });

  it("marks a stored override dirty when both drafts are cleared and applies default", async () => {
    const fetchMock = mockFetch((url, body) => {
      if (url.endsWith("/product-prices/price-setup")) {
        const baseRow = makeRows().find((r) => r.id === body.rowId);
        return {
          body: {
            ok: true,
            row: { ...baseRow, markupOverride: null, priceOverride: null },
          },
        };
      }
      throw new Error(`unexpected fetch ${url}`);
    });
    renderPanel();

    const row = rowById("stored:12");
    fireEvent.change(within(row).getByLabelText("New markup for 250"), {
      target: { value: "" },
    });
    expect(within(row).getByText("2.5×")).toBeInTheDocument();
    expect(within(row).getByText("(unsaved default)")).toBeInTheDocument();
    expect(within(row).getByText("effective 2.5×")).toBeInTheDocument();
    expect(within(row).getByText("$71.00")).toBeInTheDocument();
    expect(within(row).getByText("unsaved")).toBeInTheDocument();

    fireEvent.click(within(row).getByRole("button", { name: "Apply" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/product-prices/price-setup",
        expect.objectContaining({
          body: JSON.stringify({ rowId: 12, mode: "default" }),
        })
      );
    });
    await waitFor(() => {
      const updated = rowById("stored:12");
      expect(within(updated).getByText("(default)")).toBeInTheDocument();
      expect(within(updated).queryByText("unsaved")).not.toBeInTheDocument();
    });
  });

  it("previews the general markup when a manual row's drafts are cleared", () => {
    mockFetch(() => {
      throw new Error("unexpected fetch");
    });
    renderPanel();

    const row = rowById("stored:13");
    fireEvent.change(within(row).getByLabelText("New price for 500"), {
      target: { value: "" },
    });
    expect(within(row).getByText("2.5×")).toBeInTheDocument();
    expect(within(row).getByText("(unsaved default)")).toBeInTheDocument();
    expect(within(row).getByText("effective 2.5×")).toBeInTheDocument();
    expect(within(row).getByText("$112.00")).toBeInTheDocument();
    expect(within(row).getByText("unsaved")).toBeInTheDocument();
  });

  it("treats a row with both overrides as clean under its effective manual price", () => {
    const rows = makeRows();
    rows[0] = {
      ...rows[0],
      basePrice: 20,
      markupOverride: 2,
      priceOverride: 50,
    };
    renderPanel(rows);

    const row = rowById("stored:11");
    expect(within(row).getByText("Manual price")).toBeInTheDocument();
    expect(within(row).queryByText("(unsaved)")).not.toBeInTheDocument();
    expect(within(row).queryByText("unsaved")).not.toBeInTheDocument();
    expect(within(row).getByLabelText("New markup for 100")).toHaveValue(2);
    expect(within(row).getByLabelText("New price for 100")).toHaveValue(50);
  });

  it("surfaces validation errors for invalid drafts instead of saving the other field", async () => {
    const fetchMock = mockFetch(() => {
      throw new Error("unexpected fetch");
    });
    renderPanel();

    const manualRow = rowById("stored:13");
    fireEvent.change(within(manualRow).getByLabelText("New markup for 500"), {
      target: { value: "0" },
    });
    expect(within(manualRow).getByText("unsaved")).toBeInTheDocument();
    fireEvent.click(within(manualRow).getByRole("button", { name: "Apply" }));
    expect(await within(manualRow).findByRole("alert")).toHaveTextContent(
      "markup must be a number of at least 1"
    );

    const markupRow = rowById("stored:12");
    fireEvent.change(within(markupRow).getByLabelText("New price for 250"), {
      target: { value: "-5" },
    });
    expect(within(markupRow).getByText("unsaved")).toBeInTheDocument();
    fireEvent.click(within(markupRow).getByRole("button", { name: "Apply" }));
    expect(await within(markupRow).findByRole("alert")).toHaveTextContent(
      "price must be a number of at least 0"
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("disables Sync & populate for unquoted tiers whose options drifted", () => {
    const driftedProduct: AdminViewProduct = {
      ...PRODUCT,
      optionGroups: PRODUCT.optionGroups.map((group) =>
        group.group === "sides"
          ? { ...group, values: [{ optionId: 30, value: "Front only" }] }
          : group
      ),
    };
    mockFetch(() => {
      throw new Error("unexpected fetch");
    });
    render(
      <ProductPricesPanel
        product={driftedProduct}
        initialRows={makeRows()}
        defaultMarkup={1.6}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Expand all" }));

    const unquoted = rowById("unquoted:10-21-31-40-50");
    expect(
      within(unquoted).getByRole("button", { name: "Sync & populate" })
    ).toBeDisabled();
    expect(
      within(unquoted).getByText(
        "This combination uses option values that are no longer available."
      )
    ).toBeInTheDocument();
    expect(
      within(rowById("stored:21")).getByRole("button", {
        name: "Sync from SinaLite",
      })
    ).toBeEnabled();
  });

  it("preserves unsaved row drafts across collapse and expand", () => {
    mockFetch(() => {
      throw new Error("unexpected fetch");
    });
    renderPanel();

    const row = rowById("stored:11");
    fireEvent.change(within(row).getByLabelText("New markup for 100"), {
      target: { value: "3" },
    });
    expect(within(row).getByText("unsaved")).toBeInTheDocument();

    const frontHeader = screen.getByRole("button", {
      name: /Sides: Front only/,
    });
    fireEvent.click(frontHeader);
    expect(screen.queryByTestId("price-row-stored:11")).not.toBeInTheDocument();
    fireEvent.click(frontHeader);

    const restored = rowById("stored:11");
    expect(within(restored).getByLabelText("New markup for 100")).toHaveValue(
      3
    );
    expect(within(restored).getByLabelText("New price for 100")).toHaveValue(
      56
    );
    expect(within(restored).getByText("unsaved")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Collapse all" }));
    expect(screen.queryByTestId("price-row-stored:11")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Expand all" }));

    const afterCollapseAll = rowById("stored:11");
    expect(
      within(afterCollapseAll).getByLabelText("New markup for 100")
    ).toHaveValue(3);
    expect(within(afterCollapseAll).getByText("unsaved")).toBeInTheDocument();
  });

  it("collapses and expands groups independently", () => {
    render(
      <ProductPricesPanel
        product={PRODUCT}
        initialRows={makeRows()}
        defaultMarkup={1.6}
      />
    );

    // First sorted group (Both sides) is open; Front only starts collapsed.
    const bothHeader = screen.getByRole("button", {
      name: /Sides: Both sides/,
    });
    const frontHeader = screen.getByRole("button", {
      name: /Sides: Front only/,
    });
    expect(bothHeader).toHaveAttribute("aria-expanded", "true");
    expect(frontHeader).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("price-row-stored:11")).not.toBeInTheDocument();

    fireEvent.click(frontHeader);
    expect(frontHeader).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("price-row-stored:11")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Collapse all" }));
    expect(bothHeader).toHaveAttribute("aria-expanded", "false");
    expect(frontHeader).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("price-row-stored:11")).not.toBeInTheDocument();
    expect(screen.queryByTestId("price-row-stored:21")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Expand all" }));
    expect(bothHeader).toHaveAttribute("aria-expanded", "true");
    expect(frontHeader).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("price-row-stored:11")).toBeInTheDocument();
    expect(screen.getByTestId("price-row-stored:21")).toBeInTheDocument();
  });
});
