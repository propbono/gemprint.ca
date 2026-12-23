import {
  getActiveProductById,
  getPricing,
  getProductCategoryById,
  getProductPriceRows,
} from "@/lib/payload-data";
import { fetchSinaLitePrice } from "@/lib/sinalite";
import type { Product } from "@/payload-types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { quoteStorefrontLine } from "./order-pricing";

vi.mock("@/lib/payload-data", () => ({
  getActiveProductById: vi.fn(),
  getPricing: vi.fn(),
  getProductCategoryById: vi.fn(),
  getProductPriceRows: vi.fn(),
}));

vi.mock("@/lib/sinalite", () => ({
  fetchSinaLitePrice: vi.fn(),
}));

const product = {
  id: 1,
  name: "AQ Business Cards",
  active: true,
  sinaLiteProductId: "2",
  markup: null,
  category: null,
  optionGroups: [
    { group: "size", label: "Size", values: [{ optionId: 4, value: "3.5 x 2" }] },
    {
      group: "qty",
      values: [
        { optionId: 9, value: "250" },
        { optionId: 10, value: "500" },
      ],
    },
  ],
} as unknown as Product;

beforeEach(() => {
  vi.mocked(getActiveProductById).mockResolvedValue(product);
  vi.mocked(getPricing).mockResolvedValue(null);
  vi.mocked(getProductCategoryById).mockResolvedValue(null);
  vi.mocked(getProductPriceRows).mockResolvedValue([]);
  vi.mocked(fetchSinaLitePrice).mockResolvedValue(10);
});

describe("quoteStorefrontLine stored price matrix", () => {
  it("re-quotes a checkout line from the stored row without calling SinaLite", async () => {
    vi.mocked(getProductPriceRows).mockResolvedValue([
      { optionIds: [10, 4], basePrice: 12, priceOverride: null },
    ]);
    const result = await quoteStorefrontLine({
      productId: 1,
      variantId: "2",
      optionIds: [4],
      quantity: 500,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.unitPrice).toBe(19); // 12 × 1.6
    expect(result.fullOptionIds).toEqual([4, 10]);
    expect(fetchSinaLitePrice).not.toHaveBeenCalled();
  });

  it("keeps a stored priceOverride as the final retail unit price", async () => {
    vi.mocked(getProductPriceRows).mockResolvedValue([
      { optionIds: [4, 10], basePrice: 12, priceOverride: 25.5 },
    ]);
    const result = await quoteStorefrontLine({
      productId: 1,
      variantId: "2",
      optionIds: [4],
      quantity: 500,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.unitPrice).toBe(25.5);
    expect(fetchSinaLitePrice).not.toHaveBeenCalled();
  });

  it("falls back to the live SinaLite quote when no stored row matches", async () => {
    vi.mocked(getProductPriceRows).mockResolvedValue([
      { optionIds: [99, 99], basePrice: 5, priceOverride: null },
    ]);
    const result = await quoteStorefrontLine({
      productId: 1,
      variantId: "2",
      optionIds: [4],
      quantity: 250,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.unitPrice).toBe(16); // live 10 × 1.6
    expect(fetchSinaLitePrice).toHaveBeenCalledTimes(1);
  });
});
