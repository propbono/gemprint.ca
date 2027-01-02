import { describe, expect, it } from "vitest";
import {
  type AdminPriceRowInput,
  type AdminViewProduct,
  buildPriceGroups,
  describePriceRow,
  describePriceRows,
  formatCadPrice,
  formatMarkupMultiplier,
  parsePriceSetupChange,
  priceSetupData,
  sortAdminPriceRows,
  toAdminPriceRowInput,
  toAdminViewProduct,
  upsertAdminPriceRows,
} from "./admin-price-view";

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

const product: AdminViewProduct = {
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

function optionLabels(optionIds: number[], qtyValue: string) {
  const labels = [
    { group: "size", label: "Size", optionId: 10, value: "3.5 x 2" },
    { group: "sides", label: "Sides", optionId: 30, value: "Front only" },
    { group: "coating", label: "Coating", optionId: 40, value: "AQ" },
    {
      group: "turnaround",
      label: "Turnaround",
      optionId: 50,
      value: "Standard",
    },
    { group: "qty", label: "Quantity", optionId: 20, value: qtyValue },
  ];
  return labels.filter((label) => optionIds.includes(label.optionId));
}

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
  });
});

describe("buildPriceGroups", () => {
  const frontIds = [10, 30, 40, 50];
  const bothIds = [10, 31, 40, 50];
  const storedRows: AdminPriceRowInput[] = [
    {
      id: 11,
      key: "10-30-40-50-20",
      optionIds: [...frontIds, 20],
      optionLabels: optionLabels([...frontIds, 20], "100"),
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
      optionIds: [...frontIds, 21],
      optionLabels: optionLabels([...frontIds, 21], "250"),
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
      optionIds: [...frontIds, 22],
      optionLabels: optionLabels([...frontIds, 22], "500"),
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
      optionIds: [...bothIds, 20],
      optionLabels: optionLabels([...bothIds, 20], "100"),
      displayLabel:
        "Size: 3.5 x 2, Sides: Both sides, Coating: AQ, Turnaround: Standard, Quantity: 100",
      basePrice: 23.2,
      markupOverride: null,
      priceOverride: null,
      fetchedAt: "2027-01-02T00:00:00.000Z",
    },
  ];

  it("groups stored rows by non-quantity options and labels every option", () => {
    const groups = buildPriceGroups({
      product,
      rows: storedRows,
      productMarkup: product.markup,
      defaultMarkup: 1.6,
    });
    expect(groups).toHaveLength(2);

    const front = groups.find((group) => group.label.includes("Front only"));
    expect(front?.label).toBe(
      "Size: 3.5 x 2 · Sides: Front only · Coating: AQ · Turnaround: Standard"
    );
    expect(front?.optionIds).toEqual(frontIds);
    expect(front?.rows.map((groupRow) => groupRow.quantityLabel)).toEqual([
      "100",
      "250",
      "500",
    ]);
    expect(front?.rows.map((groupRow) => groupRow.stored)).toEqual([
      true,
      true,
      true,
    ]);
    expect(front?.rows[0]).toMatchObject({
      rowId: 11,
      source: "product-markup",
      basePrice: 18.6,
      retailPrice: 47,
      effectiveMarkup: 2.5269,
      quoteOptionIds: frontIds,
      quantityOptionId: 20,
    });
    expect(front?.rows[1]).toMatchObject({
      rowId: 12,
      source: "row-markup",
      appliedMarkup: 1.9,
      retailPrice: 54,
      effectiveMarkup: 1.9014,
    });
    expect(front?.rows[2]).toMatchObject({
      rowId: 13,
      source: "manual",
      appliedMarkup: null,
      retailPrice: 99,
      effectiveMarkup: 2.2098,
    });
    expect(front?.counts).toEqual({
      quantities: 3,
      rowMarkup: 1,
      manual: 1,
      notQuoted: 0,
    });
  });

  it("keeps stored option labels for options no longer matching the product config", () => {
    const editedProduct: AdminViewProduct = {
      ...product,
      optionGroups: product.optionGroups.map((group) =>
        group.group === "sides"
          ? { ...group, values: [{ optionId: 31, value: "Both sides" }] }
          : group
      ),
    };
    const groups = buildPriceGroups({
      product: editedProduct,
      rows: storedRows,
      productMarkup: editedProduct.markup,
      defaultMarkup: 1.6,
    });
    const front = groups.find((group) => group.optionIds.includes(30));
    expect(front?.label).toBe(
      "Size: 3.5 x 2 · Coating: AQ · Turnaround: Standard · Sides: Front only"
    );
  });

  it("lists every product quantity tier, marking never-quoted tiers as unquoted", () => {
    const groups = buildPriceGroups({
      product,
      rows: storedRows,
      productMarkup: product.markup,
      defaultMarkup: 1.6,
    });
    const both = groups.find((group) => group.label.includes("Both sides"));
    expect(both?.label).toBe(
      "Size: 3.5 x 2 · Sides: Both sides · Coating: AQ · Turnaround: Standard"
    );
    expect(both?.rows.map((groupRow) => groupRow.quantityLabel)).toEqual([
      "100",
      "250",
      "500",
    ]);
    expect(both?.rows.map((groupRow) => groupRow.stored)).toEqual([
      true,
      false,
      false,
    ]);
    expect(both?.rows[1]).toMatchObject({
      rowId: null,
      stored: false,
      basePrice: null,
      markupOverride: null,
      priceOverride: null,
      retailPrice: null,
      effectiveMarkup: null,
      source: "product-markup",
      quoteOptionIds: bothIds,
      quantity: 250,
      quantityOptionId: 21,
    });
    expect(both?.counts).toEqual({
      quantities: 3,
      rowMarkup: 0,
      manual: 0,
      notQuoted: 2,
    });
  });

  it("strips a stale stored quantity option id from its option group", () => {
    const editedProduct: AdminViewProduct = {
      ...product,
      optionGroups: product.optionGroups.map((group) =>
        group.group === "qty"
          ? {
              ...group,
              values: group.values.filter((value) => value.optionId !== 20),
            }
          : group
      ),
    };
    const groups = buildPriceGroups({
      product: editedProduct,
      rows: [storedRows[0]],
      productMarkup: editedProduct.markup,
      defaultMarkup: 1.6,
    });
    expect(groups).toHaveLength(1);
    const front = groups[0];
    expect(front.key).toBe("10-30-40-50");
    expect(front.optionIds).toEqual(frontIds);
    expect(front.label).toBe(
      "Size: 3.5 x 2 · Sides: Front only · Coating: AQ · Turnaround: Standard"
    );
    expect(front.rows.map((groupRow) => groupRow.quantityLabel)).toEqual([
      "100",
      "250",
      "500",
    ]);
    expect(front.rows.find((groupRow) => groupRow.rowId === 11)).toMatchObject({
      stored: true,
      quantity: 100,
      quantityOptionId: 20,
      quoteOptionIds: frontIds,
    });
    const unquoted = front.rows.filter((groupRow) => !groupRow.stored);
    expect(unquoted.map((groupRow) => groupRow.quantityOptionId)).toEqual([
      21, 22,
    ]);
    expect(
      unquoted.every(
        (groupRow) =>
          groupRow.quoteOptionIds.join("-") === frontIds.join("-")
      )
    ).toBe(true);
  });

  it("marks groups non-quotable when their options drift from the product", () => {
    const staleSidesProduct: AdminViewProduct = {
      ...product,
      optionGroups: product.optionGroups.map((group) =>
        group.group === "sides"
          ? { ...group, values: [{ optionId: 30, value: "Front only" }] }
          : group
      ),
    };
    const staleGroups = buildPriceGroups({
      product: staleSidesProduct,
      rows: storedRows,
      productMarkup: staleSidesProduct.markup,
      defaultMarkup: 1.6,
    });
    const both = staleGroups.find((group) => group.optionIds.includes(31));
    expect(both?.rows.every((groupRow) => !groupRow.quotable)).toBe(true);
    expect(both?.rows[0].quoteUnavailableReason).toBe(
      "This combination uses option values that are no longer available."
    );
    const front = staleGroups.find((group) => group.optionIds.includes(30));
    expect(front?.rows.every((groupRow) => groupRow.quotable)).toBe(true);
    expect(
      front?.rows.every((groupRow) => groupRow.quoteUnavailableReason === null)
    ).toBe(true);

    const missingGroupProduct: AdminViewProduct = {
      ...product,
      optionGroups: [
        ...product.optionGroups,
        {
          group: "finish",
          label: "Finish",
          values: [{ optionId: 60, value: "Gloss" }],
        },
      ],
    };
    const missingGroups = buildPriceGroups({
      product: missingGroupProduct,
      rows: storedRows,
      productMarkup: missingGroupProduct.markup,
      defaultMarkup: 1.6,
    });
    expect(missingGroups[0].rows.every((groupRow) => !groupRow.quotable)).toBe(
      true
    );
    expect(missingGroups[0].rows[0].quoteUnavailableReason).toBe(
      "Choose Finish to quote this combination."
    );
  });

  it("keeps stored rows whose quantity is outside the current price breaks", () => {
    const limitedProduct: AdminViewProduct = {
      ...product,
      minQuantity: 100,
      maxQuantity: 250,
    };
    const groups = buildPriceGroups({
      product: limitedProduct,
      rows: storedRows,
      productMarkup: limitedProduct.markup,
      defaultMarkup: 1.6,
    });
    const front = groups.find((group) => group.label.includes("Front only"));
    expect(front?.rows.map((groupRow) => groupRow.quantityLabel)).toEqual([
      "100",
      "250",
      "500",
    ]);
    expect(front?.rows[2]).toMatchObject({
      rowId: 13,
      quantity: 500,
      stored: true,
    });
  });

  it("returns no groups when the product has no stored rows", () => {
    expect(
      buildPriceGroups({
        product,
        rows: [],
        productMarkup: product.markup,
        defaultMarkup: 1.6,
      })
    ).toEqual([]);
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
