import { beforeEach, describe, expect, it, vi } from "vitest";
import { resolveCombinationRetailPrice } from "./prices/quote";
import {
  resolveQuotedPriceForCombination,
  resolveStorefrontQuote,
  validateQuoteSelection,
} from "./storefront-quote";

vi.mock("./payload-data", () => ({
  getPricing: vi.fn(async () => ({
    defaultMarkup: 1.8,
    priceRefreshDays: "3",
  })),
}));

vi.mock("./prices/quote", () => ({
  resolveCombinationRetailPrice: vi.fn(async () => ({
    price: 36,
    source: "cache",
  })),
}));

const PRODUCT = {
  id: 7,
  name: "Business Cards",
  sinaLiteProductId: "77",
  markup: null,
  minQuantity: 100,
  maxQuantity: 500,
  optionGroups: [
    {
      group: "size",
      label: "Size",
      values: [{ optionId: 4, value: "3.5 x 2" }],
    },
    {
      group: "qty",
      values: [
        { optionId: 9, value: "100" },
        { optionId: 10, value: "500" },
      ],
    },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("validateQuoteSelection", () => {
  it("returns the option list including the quantity option id", () => {
    expect(validateQuoteSelection(PRODUCT, [4], 100)).toEqual({
      ok: true,
      optionIds: [4, 9],
    });
  });

  it("rejects a quantity outside the product price breaks", () => {
    expect(validateQuoteSelection(PRODUCT, [4], 250)).toEqual({
      ok: false,
      error: "quantity 250 is not an available price break",
    });
  });
});

describe("resolveQuotedPriceForCombination", () => {
  it("applies the pricing global default markup and cadence", async () => {
    await expect(
      resolveQuotedPriceForCombination({
        product: PRODUCT,
        optionIds: [4, 9],
        pricing: { defaultMarkup: 1.8, priceRefreshDays: "3" },
      })
    ).resolves.toBe(36);
    expect(resolveCombinationRetailPrice).toHaveBeenCalledWith(
      expect.objectContaining({
        product: {
          id: 7,
          name: "Business Cards",
          sinaLiteProductId: "77",
          optionGroups: PRODUCT.optionGroups,
        },
        optionIds: [4, 9],
        markup: 1.8,
        priceRefreshDays: "3",
      })
    );
  });
});

describe("resolveStorefrontQuote", () => {
  it("validates, loads pricing when omitted and returns the price", async () => {
    await expect(
      resolveStorefrontQuote({
        product: PRODUCT,
        optionIds: [4],
        quantity: 100,
      })
    ).resolves.toEqual({ ok: true, price: 36 });
  });

  it("returns the validation error without calling the quote service", async () => {
    await expect(
      resolveStorefrontQuote({
        product: PRODUCT,
        optionIds: [4],
        quantity: 250,
      })
    ).resolves.toEqual({
      ok: false,
      error: "quantity 250 is not an available price break",
    });
    expect(resolveCombinationRetailPrice).not.toHaveBeenCalled();
  });
});
