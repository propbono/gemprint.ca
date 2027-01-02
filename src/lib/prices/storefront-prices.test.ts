import { describe, expect, it } from "vitest";
import type { StoredPriceRow } from "./storefront-prices";
import {
  canonicalOptionIds,
  effectiveRowMarkup,
  findStoredPriceRow,
  formatOptionDisplayLabel,
  hasManualPriceOverride,
  optionIdsKey,
  resolveOptionLabels,
  rowOptionIds,
  rowRetailPrice,
  storedCombinationPrice,
} from "./storefront-prices";

describe("option-id set matching", () => {
  it("canonicalizes order and duplicates", () => {
    expect(canonicalOptionIds([540, 4, 30, 4])).toEqual([4, 30, 540]);
    expect(optionIdsKey([540, 4, 30])).toBe(optionIdsKey([30, 540, 4]));
  });

  it("matches a stored row regardless of option-id array order", () => {
    const rows = [
      { optionIds: [30, 540, 4], basePrice: 12, priceOverride: null },
    ];
    const row = findStoredPriceRow(rows, [4, 30, 540]);
    expect(row).toBe(rows[0]);
    expect(storedCombinationPrice(rows, [540, 4, 30], 1.6)).toBe(19);
  });

  it("uses the canonical key over a stale optionIds array", () => {
    const row = { key: "4-10", optionIds: [4, 9], basePrice: 10 };
    expect(rowOptionIds(row)).toEqual([4, 10]);
    expect(findStoredPriceRow([row], [4, 10])).toBe(row);
    expect(findStoredPriceRow([row], [4, 9])).toBeNull();
  });

  it("falls back to parsing the SinaLite key when optionIds is missing", () => {
    const row = { key: "4-5-30-79-93-540", basePrice: 10 };
    expect(rowOptionIds(row)).toEqual([4, 5, 30, 79, 93, 540]);
    expect(storedCombinationPrice([row], [540, 4, 93, 5, 79, 30], 1.6)).toBe(
      16
    );
  });

  it("returns null when no stored row matches", () => {
    const rows = [{ optionIds: [1, 2], basePrice: 10, priceOverride: null }];
    expect(storedCombinationPrice(rows, [1, 3], 1.6)).toBeNull();
    expect(storedCombinationPrice([], [1, 2], 1.6)).toBeNull();
    expect(
      storedCombinationPrice([{ optionIds: [1, 2], basePrice: 10 }], [], 1.6)
    ).toBeNull();
  });
});

describe("rowRetailPrice", () => {
  it("applies the markup to basePrice", () => {
    expect(rowRetailPrice({ basePrice: 10 }, 1.6)).toBe(16);
  });

  it("uses priceOverride as the final retail price without markup", () => {
    // 25.5 is already retail — markup must not be applied.
    expect(rowRetailPrice({ basePrice: 10, priceOverride: 25.5 }, 1.6)).toBe(
      25.5
    );
    expect(rowRetailPrice({ basePrice: 10, priceOverride: 0 }, 2.5)).toBe(0);
  });

  it("applies a per-row markupOverride over the product markup", () => {
    expect(rowRetailPrice({ basePrice: 10, markupOverride: 2.5 }, 1.6)).toBe(
      25
    );
    expect(effectiveRowMarkup({ markupOverride: 2.5 }, 1.6)).toBe(2.5);
    expect(effectiveRowMarkup({ markupOverride: null }, 1.6)).toBe(1.6);
    expect(effectiveRowMarkup({}, 1.6)).toBe(1.6);
    // A final retail priceOverride still wins over markupOverride.
    expect(
      rowRetailPrice(
        { basePrice: 10, markupOverride: 2.5, priceOverride: 19.99 },
        1.6
      )
    ).toBe(19.99);
  });

  it("returns null when the row has no usable price", () => {
    expect(rowRetailPrice({ basePrice: null }, 1.6)).toBeNull();
    expect(rowRetailPrice({}, 1.6)).toBeNull();
  });

  it("treats any finite priceOverride as a manual override", () => {
    expect(hasManualPriceOverride({ priceOverride: 25 })).toBe(true);
    const withBoth: StoredPriceRow = {
      priceOverride: 25,
      markupOverride: 2.5,
    };
    expect(hasManualPriceOverride(withBoth)).toBe(true);
    expect(hasManualPriceOverride({ priceOverride: null })).toBe(false);
    const markupOnly: StoredPriceRow = { markupOverride: 2.5 };
    expect(hasManualPriceOverride(markupOnly)).toBe(false);
  });
});

describe("human-readable option labels", () => {
  const optionGroups = [
    {
      group: "size",
      label: "Size",
      values: [{ optionId: 4, value: "3.5 x 2" }],
    },
    {
      group: "qty",
      values: [
        { optionId: 9, value: "250" },
        { optionId: 10, value: "500" },
      ],
    },
    {
      group: "sides",
      label: "Printed Sides",
      values: [{ optionId: 30, value: "Double-sided" }],
    },
  ];

  it("resolves option ids to group label + value in product group order", () => {
    expect(resolveOptionLabels(optionGroups, [9, 4])).toEqual([
      {
        group: "size",
        label: "Size",
        optionId: 4,
        value: "3.5 x 2",
      },
      { group: "qty", label: "qty", optionId: 9, value: "250" },
    ]);
  });

  it("skips unknown option ids and tolerates missing/empty option groups", () => {
    expect(resolveOptionLabels(optionGroups, [4, 999])).toEqual([
      { group: "size", label: "Size", optionId: 4, value: "3.5 x 2" },
    ]);
    expect(resolveOptionLabels(null, [4])).toEqual([]);
    expect(resolveOptionLabels([], [])).toEqual([]);
  });

  it("formats a one-line display label", () => {
    expect(
      formatOptionDisplayLabel(resolveOptionLabels(optionGroups, [4, 30, 9]))
    ).toBe("Size: 3.5 x 2, qty: 250, Printed Sides: Double-sided");
    expect(formatOptionDisplayLabel([])).toBeNull();
  });

  it("treats existing rows without labels as valid rows", () => {
    const rows = [
      {
        id: 1,
        optionIds: [4, 9],
        basePrice: 12,
        priceOverride: null,
        fetchedAt: "2026-01-01T00:00:00.000Z",
      },
    ];
    expect(findStoredPriceRow(rows, [4, 9])).toBe(rows[0]);
  });
});
