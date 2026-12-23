import { describe, expect, it } from "vitest";
import {
  canonicalOptionIds,
  cheapestStoredRetailPrice,
  findStoredPriceRow,
  optionIdsKey,
  productFromPriceWithRows,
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

  it("returns null when the row has no usable price", () => {
    expect(rowRetailPrice({ basePrice: null }, 1.6)).toBeNull();
    expect(rowRetailPrice({}, 1.6)).toBeNull();
  });
});

describe("cheapestStoredRetailPrice", () => {
  it("returns the cheapest retail price across rows", () => {
    const rows = [
      { optionIds: [1], basePrice: 20, priceOverride: null }, // 32
      { optionIds: [2], basePrice: 10, priceOverride: null }, // 16
      { optionIds: [3], basePrice: 5, priceOverride: 40 }, // override 40
    ];
    expect(cheapestStoredRetailPrice(rows, 1.6)).toBe(16);
  });

  it("uses overrides without markup when computing the cheapest", () => {
    const rows = [
      { optionIds: [1], basePrice: 20, priceOverride: null }, // 32
      { optionIds: [2], basePrice: 100, priceOverride: 9.5 }, // override 9.5
    ];
    expect(cheapestStoredRetailPrice(rows, 1.6)).toBe(9.5);
  });

  it("returns null for no rows or no usable prices", () => {
    expect(cheapestStoredRetailPrice([], 1.6)).toBeNull();
    expect(cheapestStoredRetailPrice(null, 1.6)).toBeNull();
    expect(
      cheapestStoredRetailPrice([{ optionIds: [1], basePrice: null }], 1.6)
    ).toBeNull();
  });
});

describe("productFromPriceWithRows", () => {
  it("uses the cheapest stored retail price when rows exist", () => {
    const rows = [
      { optionIds: [1], basePrice: 12, priceOverride: null }, // 19
      { optionIds: [2], basePrice: 8, priceOverride: null }, // 13
    ];
    expect(
      productFromPriceWithRows({ basePrice: 999, markup: null }, rows, 1.6)
    ).toBe(13);
  });

  it("resolves the product markup over the default", () => {
    const rows = [{ optionIds: [1], basePrice: 10, priceOverride: null }];
    expect(
      productFromPriceWithRows({ basePrice: 1, markup: 2 }, rows, 1.6)
    ).toBe(20);
    expect(
      productFromPriceWithRows({ basePrice: 1, markup: null }, rows, 1.6)
    ).toBe(16);
  });

  it("keeps an override untouched when it is the cheapest", () => {
    const rows = [
      { optionIds: [1], basePrice: 30, priceOverride: null }, // 48
      { optionIds: [2], basePrice: 30, priceOverride: 7 }, // override 7
    ];
    expect(
      productFromPriceWithRows({ basePrice: 30, markup: null }, rows, 1.6)
    ).toBe(7);
  });

  it("falls back to basePrice × markup when the product has no stored rows", () => {
    expect(
      productFromPriceWithRows({ basePrice: 10, markup: null }, [], 1.6)
    ).toBe(16);
    expect(
      productFromPriceWithRows({ basePrice: 10, markup: 2 }, undefined, 1.6)
    ).toBe(20);
    expect(
      productFromPriceWithRows({ basePrice: null, markup: null }, null, 1.6)
    ).toBeNull();
  });
});
