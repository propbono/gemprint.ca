import {
  getActiveProductById,
  getPricing,
  getProductCategoryById,
} from "@/lib/payload-data";
import { resolveCombinationRetailPrice } from "@/lib/prices/quote";
import type { Product } from "@/payload-types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { quoteStorefrontLine } from "./order-pricing";

vi.mock("@/lib/payload-data", () => ({
  getActiveProductById: vi.fn(),
  getPricing: vi.fn(),
  getProductCategoryById: vi.fn(),
}));

vi.mock("@/lib/prices/quote", () => ({
  resolveCombinationRetailPrice: vi.fn(),
}));

const product = {
  id: 1,
  name: "AQ Business Cards",
  active: true,
  sinaLiteProductId: "2",
  markup: null,
  category: null,
  optionGroups: [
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
  ],
} as unknown as Product;

beforeEach(() => {
  vi.mocked(getActiveProductById).mockResolvedValue(product);
  vi.mocked(getPricing).mockResolvedValue(null);
  vi.mocked(getProductCategoryById).mockResolvedValue(null);
  vi.mocked(resolveCombinationRetailPrice).mockResolvedValue({
    price: 19,
    source: "cache",
    recorded: false,
  });
});

describe("quoteStorefrontLine", () => {
  it("re-quotes a checkout line through the shared write-through service", async () => {
    const result = await quoteStorefrontLine({
      productId: 1,
      variantId: "2",
      optionIds: [4],
      quantity: 500,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.unitPrice).toBe(19);
    // The complete combination (size + quantity break) is passed through.
    expect(resolveCombinationRetailPrice).toHaveBeenCalledWith(
      expect.objectContaining({
        product: {
          id: 1,
          name: "AQ Business Cards",
          sinaLiteProductId: "2",
          optionGroups: product.optionGroups,
        },
        optionIds: [4, 10],
        markup: 1.6,
        useSharedCache: false,
      })
    );
  });

  it("keeps the quote-service retail unit price (override included)", async () => {
    vi.mocked(resolveCombinationRetailPrice).mockResolvedValue({
      price: 25.5,
      source: "override",
      recorded: false,
    });
    const result = await quoteStorefrontLine({
      productId: 1,
      variantId: "2",
      optionIds: [4],
      quantity: 500,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.unitPrice).toBe(25.5);
  });

  it("returns a 422 when the service cannot price the combination", async () => {
    vi.mocked(resolveCombinationRetailPrice).mockResolvedValue({
      price: null,
      source: null,
    });
    const result = await quoteStorefrontLine({
      productId: 1,
      variantId: "2",
      optionIds: [4],
      quantity: 250,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.status).toBe(422);
  });
});
