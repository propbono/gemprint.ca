import { describe, expect, it } from "vitest";
import {
  canonicalOptionIds,
  findStoredPriceRow,
  optionIdsKey,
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
