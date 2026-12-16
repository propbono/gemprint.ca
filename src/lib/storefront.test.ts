import { describe, expect, it } from "vitest";
import {
  type StorefrontVariant,
  computeStorefrontPrice,
  isStorefrontEnabled,
  priceBreakSteps,
  productFromPrice,
  resolveMarkup,
  validateCombination,
  validatePriceRequestShape,
} from "./storefront";

function variantWithQuantities(
  quantities: string[],
  min?: number | null,
  max?: number | null
): StorefrontVariant {
  return {
    name: "test",
    sinaLiteProductId: "2",
    minQuantity: min,
    maxQuantity: max,
    optionGroups: [
      {
        group: "qty",
        values: quantities.map((value, index) => ({
          optionId: index + 1,
          value,
        })),
      },
    ],
  };
}

describe("computeStorefrontPrice", () => {
  it("rounds sinaLite price × markup to the nearest integer", () => {
    expect(computeStorefrontPrice(11.75, 1.6)).toBe(19);
    expect(computeStorefrontPrice(10, 1.5)).toBe(15);
  });
});

describe("resolveMarkup", () => {
  it("uses the per-product override when present", () => {
    expect(resolveMarkup(2, 1.6)).toBe(2);
  });

  it("falls back to the default markup otherwise", () => {
    expect(resolveMarkup(null, 1.6)).toBe(1.6);
    expect(resolveMarkup(undefined, 1.6)).toBe(1.6);
  });
});

describe("productFromPrice", () => {
  it("applies the per-product override", () => {
    expect(productFromPrice({ sinaLiteBasePrice: 10, markup: 2 }, 1.6)).toBe(
      20
    );
  });

  it("falls back to the global default", () => {
    expect(productFromPrice({ sinaLiteBasePrice: 10, markup: null }, 1.6)).toBe(
      16
    );
  });

  it("returns null when there is no base price", () => {
    expect(
      productFromPrice({ sinaLiteBasePrice: null, markup: null }, 1.6)
    ).toBeNull();
  });
});

describe("priceBreakSteps", () => {
  it("keeps only steps inside minQuantity/maxQuantity", () => {
    const variant = variantWithQuantities(
      ["50", "250", "500", "100000"],
      250,
      25000
    );
    expect(priceBreakSteps(variant)).toEqual([250, 500]);
  });

  it("sorts the steps numerically", () => {
    const variant = variantWithQuantities(["500", "250", "750"]);
    expect(priceBreakSteps(variant)).toEqual([250, 500, 750]);
  });
});

describe("validateCombination", () => {
  it("rejects a quantity outside the price breaks", () => {
    const variant = variantWithQuantities(["250", "500"], 250, 500);
    expect(validateCombination(variant, [], 999).ok).toBe(false);
  });

  it("rejects an unknown option id", () => {
    const variant: StorefrontVariant = {
      name: "test",
      sinaLiteProductId: "2",
      optionGroups: [
        { group: "qty", values: [{ optionId: 9, value: "250" }] },
        { group: "size", values: [{ optionId: 4, value: "3.5 x 2" }] },
      ],
    };
    expect(validateCombination(variant, [999], 250).ok).toBe(false);
  });

  it("accepts a valid combination and appends the quantity option id", () => {
    const variant: StorefrontVariant = {
      name: "test",
      sinaLiteProductId: "2",
      optionGroups: [
        { group: "qty", values: [{ optionId: 9, value: "250" }] },
        { group: "size", values: [{ optionId: 4, value: "3.5 x 2" }] },
      ],
    };
    expect(validateCombination(variant, [4], 250)).toEqual({
      ok: true,
      optionIds: [4, 9],
    });
  });

  it("rejects a client-supplied qty option id", () => {
    const variant: StorefrontVariant = {
      name: "test",
      sinaLiteProductId: "2",
      optionGroups: [
        { group: "qty", values: [{ optionId: 9, value: "250" }] },
        { group: "size", values: [{ optionId: 4, value: "3.5 x 2" }] },
      ],
    };
    expect(validateCombination(variant, [9], 250).ok).toBe(false);
  });

  it("rejects duplicate option ids", () => {
    const variant: StorefrontVariant = {
      name: "test",
      sinaLiteProductId: "2",
      optionGroups: [
        { group: "qty", values: [{ optionId: 9, value: "250" }] },
        { group: "size", values: [{ optionId: 4, value: "3.5 x 2" }] },
      ],
    };
    expect(validateCombination(variant, [4, 4], 250).ok).toBe(false);
  });

  it("rejects two options from the same group", () => {
    const variant: StorefrontVariant = {
      name: "test",
      sinaLiteProductId: "2",
      optionGroups: [
        { group: "qty", values: [{ optionId: 9, value: "250" }] },
        {
          group: "size",
          values: [
            { optionId: 4, value: "3.5 x 2" },
            { optionId: 542, value: "3.5 x 1.75" },
          ],
        },
      ],
    };
    expect(validateCombination(variant, [4, 542], 250).ok).toBe(false);
  });
});

describe("validatePriceRequestShape", () => {
  it("rejects an amount field from the client", () => {
    const result = validatePriceRequestShape({
      productId: 1,
      variantId: "2",
      optionIds: [4],
      quantity: 250,
      amount: 10,
    });
    expect(result.ok).toBe(false);
  });

  it("rejects a price field from the client", () => {
    const result = validatePriceRequestShape({
      productId: 1,
      variantId: "2",
      optionIds: [4],
      quantity: 250,
      price: 19,
    });
    expect(result.ok).toBe(false);
  });

  it("accepts ids + quantity only", () => {
    const result = validatePriceRequestShape({
      productId: 1,
      variantId: "2",
      optionIds: [4],
      quantity: 250,
    });
    expect(result.ok).toBe(true);
  });

  it("rejects non-object bodies", () => {
    expect(validatePriceRequestShape("nope").ok).toBe(false);
    expect(validatePriceRequestShape(null).ok).toBe(false);
    expect(validatePriceRequestShape([1, 2]).ok).toBe(false);
  });
});

describe("isStorefrontEnabled", () => {
  it("is off by default, so the product routes 404", () => {
    expect(isStorefrontEnabled({})).toBe(false);
    expect(isStorefrontEnabled({ STOREFRONT_ENABLED: "false" })).toBe(false);
  });

  it("is on for true/1", () => {
    expect(isStorefrontEnabled({ STOREFRONT_ENABLED: "true" })).toBe(true);
    expect(isStorefrontEnabled({ STOREFRONT_ENABLED: "1" })).toBe(true);
  });
});
