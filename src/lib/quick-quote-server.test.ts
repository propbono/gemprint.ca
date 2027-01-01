import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CatalogProduct, QuickQuoteProduct } from "./catalog";
import { getPricing } from "./payload-data";
import { resolveCombinationRetailPrice } from "./prices/quote";
import { getQuickQuoteInitialQuote } from "./quick-quote-server";

vi.mock("./payload-data", () => ({
  getPricing: vi.fn(),
}));

vi.mock("./prices/quote", () => ({
  resolveCombinationRetailPrice: vi.fn(),
}));

function quickQuoteProduct(): QuickQuoteProduct {
  const product: CatalogProduct = {
    id: 11,
    name: "Business Cards 14pt + AQ",
    slug: "business-cards-14pt-aq",
    sinaLiteProductId: "2",
    basePrice: 10,
    minQuantity: 100,
    maxQuantity: 1000,
    markup: 2,
    image: null,
    description: null,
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
          { optionId: 10, value: "250" },
        ],
      },
    ],
  };
  return {
    slug: product.slug,
    name: product.name,
    shortName: "Cards",
    image: null,
    categorySlug: "business-cards",
    product,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getPricing).mockResolvedValue(null);
  vi.mocked(resolveCombinationRetailPrice).mockResolvedValue({
    price: 44,
    source: "cache",
  });
});

describe("getQuickQuoteInitialQuote", () => {
  it("computes the default widget quote on the server through the shared price path", async () => {
    const quote = await getQuickQuoteInitialQuote([quickQuoteProduct()]);

    expect(quote).toEqual({
      productId: 11,
      quantity: 100,
      optionKey: "4",
      price: 44,
    });
    expect(getPricing).toHaveBeenCalledTimes(1);
    expect(getPricing).toHaveBeenCalledWith(true);
    expect(resolveCombinationRetailPrice).toHaveBeenCalledWith(
      expect.objectContaining({
        product: expect.objectContaining({
          id: 11,
          sinaLiteProductId: "2",
        }),
        optionIds: [4, 9],
        markup: 2,
      })
    );
  });

  it("returns null for an empty widget product list", async () => {
    await expect(getQuickQuoteInitialQuote([])).resolves.toBeNull();
    expect(resolveCombinationRetailPrice).not.toHaveBeenCalled();
  });

  it("returns null when SinaLite cannot price the default combination", async () => {
    vi.mocked(resolveCombinationRetailPrice).mockResolvedValueOnce({
      price: null,
      source: null,
    });

    await expect(
      getQuickQuoteInitialQuote([quickQuoteProduct()])
    ).resolves.toBeNull();
  });

  it("returns null when the quote service throws so the page still renders", async () => {
    vi.mocked(resolveCombinationRetailPrice).mockRejectedValueOnce(
      new Error("upstream down")
    );

    await expect(
      getQuickQuoteInitialQuote([quickQuoteProduct()])
    ).resolves.toBeNull();
  });

  it("returns null when the pricing read throws so the page still renders", async () => {
    vi.mocked(getPricing).mockRejectedValueOnce(new Error("database down"));

    await expect(
      getQuickQuoteInitialQuote([quickQuoteProduct()])
    ).resolves.toBeNull();
    expect(resolveCombinationRetailPrice).not.toHaveBeenCalled();
  });

  it("returns null when the default selection has no valid quantity", async () => {
    const entry = quickQuoteProduct();
    entry.product.optionGroups = [
      {
        group: "size",
        label: "Size",
        values: [{ optionId: 4, value: "3.5 x 2" }],
      },
    ];

    await expect(getQuickQuoteInitialQuote([entry])).resolves.toBeNull();
  });
});
