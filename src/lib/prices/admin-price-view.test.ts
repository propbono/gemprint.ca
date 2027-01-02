import { describe, expect, it } from "vitest";
import {
  type AdminPriceRowInput,
  applyPriceSetupToRow,
  describePriceRow,
  describePriceRows,
  filterPriceRowsByOptionValues,
  formatCadPrice,
  formatMarkupMultiplier,
  parseOptionValueFilter,
  parsePriceSetupChange,
  previewPriceSetup,
  priceSetupData,
  quoteRequestForSelection,
  rowMatchesOptionFilter,
  sortAdminPriceRows,
  toAdminPriceRowInput,
  toAdminViewProduct,
  upsertAdminPriceRows,
} from "./admin-price-view";
import { markupFromPrice } from "./markup";

function row(
  overrides: Partial<AdminPriceRowInput> & { id: number }
): AdminPriceRowInput {
  return {
    key: "10-20-30",
    optionIds: [10, 20, 30],
    optionLabels: [],
    displayLabel: `Row ${overrides.id}`,
    basePrice: 20,
    markupOverride: null,
    priceOverride: null,
    fetchedAt: "2027-01-02T00:00:00.000Z",
    ...overrides,
  };
}

const product = {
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

describe("admin price row normalisation", () => {
  it("normalises a stored product-prices doc and falls back to labels/key", () => {
    expect(
      toAdminPriceRowInput({
        id: 5,
        key: "10-20",
        optionIds: [10, 20],
        basePrice: "20.5",
        markupOverride: 2,
        priceOverride: null,
        optionLabels: [
          {
            group: "size",
            label: "Size",
            optionId: 10,
            value: "3.5 x 2",
          },
        ],
        fetchedAt: "2027-01-02T00:00:00.000Z",
      })
    ).toEqual({
      id: 5,
      key: "10-20",
      optionIds: [10, 20],
      optionLabels: [
        { group: "size", label: "Size", optionId: 10, value: "3.5 x 2" },
      ],
      displayLabel: "Size: 3.5 x 2",
      basePrice: 20.5,
      markupOverride: 2,
      priceOverride: null,
      fetchedAt: "2027-01-02T00:00:00.000Z",
    });

    expect(
      toAdminPriceRowInput({ id: "9", optionIds: [4, 5], basePrice: 10 })
    ).toMatchObject({
      id: "9",
      key: "4-5",
      displayLabel: "4-5",
    });
    expect(toAdminPriceRowInput({ key: "no-id" })).toBeNull();
  });

  it("normalises the product shape for the view", () => {
    expect(
      toAdminViewProduct({
        id: 7,
        name: "Cards",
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
          { group: "ignored" },
        ],
      })
    ).toEqual({
      id: 7,
      name: "Cards",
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
        { group: "ignored", label: null, values: [] },
      ],
    });
    expect(toAdminViewProduct({ id: "nope" })).toBeNull();
  });
});

describe("price resolution order and markup math", () => {
  const context = { productMarkup: 2.5, defaultMarkup: 1.6 };

  it("manual priceOverride wins as-is over row markup and general markup", () => {
    const described = describePriceRow(
      row({ id: 1, priceOverride: 60, markupOverride: 3 }),
      context
    );
    expect(described.source).toBe("manual");
    expect(described.retailPrice).toBe(60);
    expect(described.effectiveMarkup).toBe(3);
    expect(described.appliedMarkup).toBeNull();
  });

  it("per-row markupOverride wins over the product markup", () => {
    const described = describePriceRow(
      row({ id: 2, markupOverride: 2 }),
      context
    );
    expect(described.source).toBe("row-markup");
    expect(described.retailPrice).toBe(40);
    expect(described.appliedMarkup).toBe(2);
    expect(described.effectiveMarkup).toBe(2);
  });

  it("falls back to the product markup before the global default", () => {
    const described = describePriceRow(row({ id: 3 }), context);
    expect(described.source).toBe("product-markup");
    expect(described.retailPrice).toBe(50);
    expect(described.appliedMarkup).toBe(2.5);
    expect(described.effectiveMarkup).toBe(2.5);
  });

  it("uses pricing.defaultMarkup when the product has no markup", () => {
    const described = describePriceRow(row({ id: 4 }), {
      productMarkup: null,
      defaultMarkup: 1.6,
    });
    expect(described.source).toBe("global-markup");
    expect(described.retailPrice).toBe(32);
    expect(described.appliedMarkup).toBe(1.6);
    expect(described.effectiveMarkup).toBe(1.6);
  });

  it("rounds retail like the storefront and recalculates effective markup from it", () => {
    const described = describePriceRow(
      row({ id: 5, basePrice: 20.75, markupOverride: 2.5 }),
      context
    );
    expect(described.retailPrice).toBe(52);
    expect(described.effectiveMarkup).toBe(2.506);
  });

  it("handles a zero manual price and unusable base prices", () => {
    expect(
      describePriceRow(row({ id: 6, priceOverride: 0 }), context)
    ).toMatchObject({
      source: "manual",
      retailPrice: 0,
      effectiveMarkup: 0,
    });
    expect(markupFromPrice(0, 50)).toBeNull();
    expect(markupFromPrice(20, -1)).toBeNull();
    expect(formatCadPrice(null)).toBe("—");
    expect(formatMarkupMultiplier(null)).toBe("—");
    expect(formatCadPrice(50)).toBe("$50.00");
    expect(formatMarkupMultiplier(2.506)).toBe("2.506×");
  });

  it("sorts and describes rows readably", () => {
    const rows = [
      row({ id: 1, displayLabel: "Row 10" }),
      row({ id: 2, displayLabel: "Row 2" }),
    ];
    expect(sortAdminPriceRows(rows).map((r) => r.id)).toEqual([2, 1]);
    expect(describePriceRows(rows, context).map((r) => r.id)).toEqual([2, 1]);
  });
});

describe("price setup choices", () => {
  it("parses default, markup and manual choices and rejects invalid input", () => {
    expect(parsePriceSetupChange({ mode: "default" })).toEqual({
      ok: true,
      change: { mode: "default" },
    });
    expect(parsePriceSetupChange({ mode: "markup", markup: "2.5" })).toEqual({
      ok: true,
      change: { mode: "markup", markup: 2.5 },
    });
    expect(parsePriceSetupChange({ mode: "manual", price: "49.99" })).toEqual({
      ok: true,
      change: { mode: "manual", price: 49.99 },
    });
    expect(parsePriceSetupChange({ mode: "markup" }).ok).toBe(false);
    expect(parsePriceSetupChange({ mode: "markup", markup: 0.5 }).ok).toBe(
      false
    );
    expect(parsePriceSetupChange({ mode: "manual", price: -1 }).ok).toBe(false);
    expect(parsePriceSetupChange({ mode: "bogus" }).ok).toBe(false);
    expect(parsePriceSetupChange(null).ok).toBe(false);
  });

  it("treats the three modes as exclusive and clears both on default", () => {
    expect(priceSetupData({ mode: "default" })).toEqual({
      markupOverride: null,
      priceOverride: null,
    });
    expect(priceSetupData({ mode: "markup", markup: 2 })).toEqual({
      markupOverride: 2,
      priceOverride: null,
    });
    expect(priceSetupData({ mode: "manual", price: 45 })).toEqual({
      markupOverride: null,
      priceOverride: 45,
    });

    const withBoth = row({ id: 1, markupOverride: 3, priceOverride: 60 });
    expect(
      applyPriceSetupToRow(withBoth, { mode: "markup", markup: 2 })
    ).toMatchObject({ markupOverride: 2, priceOverride: null });
    expect(
      applyPriceSetupToRow(withBoth, { mode: "manual", price: 45 })
    ).toMatchObject({ markupOverride: null, priceOverride: 45 });
    expect(applyPriceSetupToRow(withBoth, { mode: "default" })).toMatchObject({
      markupOverride: null,
      priceOverride: null,
    });
  });
});

describe("bulk option-value filter and preview", () => {
  const rows = [
    row({
      id: 1,
      optionIds: [10, 20, 30],
      displayLabel: "3.5 x 2 · Front only · 100",
    }),
    row({
      id: 2,
      optionIds: [10, 21, 30],
      displayLabel: "3.5 x 2 · Front only · 250",
      basePrice: 30,
    }),
    row({
      id: 3,
      optionIds: [10, 20, 31],
      displayLabel: "3.5 x 2 · Both sides · 100",
      basePrice: 25,
    }),
  ];

  it("validates option-value filters", () => {
    expect(parseOptionValueFilter({ size: [10], sides: [30, 31] })).toEqual({
      ok: true,
      filter: { size: [10], sides: [30, 31] },
    });
    expect(parseOptionValueFilter({}).ok).toBe(false);
    expect(parseOptionValueFilter({ size: [] }).ok).toBe(false);
    expect(parseOptionValueFilter({ size: ["x"] }).ok).toBe(false);
    expect(parseOptionValueFilter(null).ok).toBe(false);
  });

  it("ANDs constrained groups and ORs values within a group", () => {
    expect(rowMatchesOptionFilter(rows[0], { sides: [30, 31] })).toBe(true);
    expect(rowMatchesOptionFilter(rows[2], { sides: [30, 31] })).toBe(true);
    expect(rowMatchesOptionFilter(rows[1], { sides: [31] })).toBe(false);
    expect(rowMatchesOptionFilter(rows[1], { sides: [30], qty: [21] })).toBe(
      true
    );
    expect(rowMatchesOptionFilter(rows[0], { sides: [30], qty: [21] })).toBe(
      false
    );
    expect(rowMatchesOptionFilter(rows[0], {})).toBe(false);
    expect(
      filterPriceRowsByOptionValues(rows, { sides: [30] }).map((r) => r.id)
    ).toEqual([1, 2]);
  });

  it("previews before/after price and effective markup for matched rows", () => {
    const preview = previewPriceSetup({
      rows,
      filter: { sides: [30] },
      change: { mode: "markup", markup: 3 },
      productMarkup: 2.5,
      defaultMarkup: 1.6,
    });
    expect(preview.matchedCount).toBe(2);
    expect(preview.matchedIds).toEqual([1, 2]);
    expect(preview.rows).toEqual([
      {
        rowId: 1,
        label: "3.5 x 2 · Front only · 100",
        beforeRetailPrice: 50,
        afterRetailPrice: 60,
        beforeEffectiveMarkup: 2.5,
        afterEffectiveMarkup: 3,
        beforeSource: "product-markup",
        afterSource: "row-markup",
      },
      {
        rowId: 2,
        label: "3.5 x 2 · Front only · 250",
        beforeRetailPrice: 75,
        afterRetailPrice: 90,
        beforeEffectiveMarkup: 2.5,
        afterEffectiveMarkup: 3,
        beforeSource: "product-markup",
        afterSource: "row-markup",
      },
    ]);

    const manualPreview = previewPriceSetup({
      rows,
      filter: { qty: [21] },
      change: { mode: "manual", price: 100 },
      productMarkup: 2.5,
      defaultMarkup: 1.6,
    });
    expect(manualPreview.rows[0]).toMatchObject({
      beforeRetailPrice: 75,
      afterRetailPrice: 100,
      afterEffectiveMarkup: 3.3333,
      afterSource: "manual",
    });

    const resetPreview = previewPriceSetup({
      rows: [row({ id: 9, markupOverride: 4, priceOverride: 90 })],
      filter: { size: [10] },
      change: { mode: "default" },
      productMarkup: 2.5,
      defaultMarkup: 1.6,
    });
    expect(resetPreview.rows[0]).toMatchObject({
      beforeRetailPrice: 90,
      afterRetailPrice: 50,
      beforeSource: "manual",
      afterSource: "product-markup",
    });
  });
});

describe("quote request builder for check price", () => {
  it("builds the quote-item request from selected non-qty options and quantity", () => {
    expect(
      quoteRequestForSelection(product, { size: 10, sides: 31 }, 250)
    ).toEqual({
      ok: true,
      productId: 7,
      optionIds: [10, 31],
      quantity: 250,
    });
  });

  it("rejects incomplete or invalid selections", () => {
    expect(quoteRequestForSelection(product, { sides: 31 }, 100).ok).toBe(
      false
    );
    expect(quoteRequestForSelection(product, { size: 10 }, null).ok).toBe(
      false
    );
    expect(
      quoteRequestForSelection(product, { size: 10, sides: 31 }, 999).ok
    ).toBe(false);
  });
});

describe("row state merging", () => {
  it("replaces updated rows by id, appends new rows and sorts", () => {
    const existing = [
      row({ id: 1, displayLabel: "B" }),
      row({ id: 2, displayLabel: "A" }),
    ];
    const merged = upsertAdminPriceRows(existing, [
      row({ id: 1, displayLabel: "B", priceOverride: 55 }),
      row({ id: 3, displayLabel: "C" }),
    ]);
    expect(merged.map((r) => r.id)).toEqual([2, 1, 3]);
    expect(merged.find((r) => r.id === 1)?.priceOverride).toBe(55);
  });
});
