import { getActiveProductById, getPricing } from "@/lib/payload-data";
import { fetchSinaLitePrice } from "@/lib/sinalite";
import type { Product } from "@/payload-types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

vi.mock("@/lib/payload-data", () => ({
  getActiveProductById: vi.fn(),
  getPricing: vi.fn(),
}));

vi.mock("@/lib/sinalite", () => ({
  fetchSinaLitePrice: vi.fn(),
  priceCacheKey: (variantId: string, optionIds: number[]) =>
    `${variantId}:${[...optionIds].sort((a, b) => a - b).join(",")}`,
  createPriceCache: () => {
    const store = new Map<string, number | null>();
    return {
      get: (key: string) => store.get(key),
      set: (key: string, value: number | null) => store.set(key, value),
    };
  },
}));

const product = {
  id: 1,
  active: true,
  sinaLiteProductId: "2",
  markup: null,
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

function request(body: unknown) {
  return new Request("http://localhost/api/storefront/price", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  process.env.STOREFRONT_ENABLED = "true";
  vi.mocked(getActiveProductById).mockResolvedValue(product);
  vi.mocked(getPricing).mockResolvedValue(null);
  vi.mocked(fetchSinaLitePrice).mockResolvedValue(10);
});

afterEach(() => {
  process.env.STOREFRONT_ENABLED = undefined;
  vi.clearAllMocks();
});

describe("storefront price route batch quoting", () => {
  it("returns one tier per requested quantity for a batch request", async () => {
    const response = await POST(
      request({
        productId: 1,
        variantId: "2",
        optionIds: [4],
        quantities: [250, 500],
      })
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      tiers: Array<{ quantity: number; price: number | null }>;
    };
    expect(body.tiers.map((tier) => tier.quantity)).toEqual([250, 500]);
    // 10 (SinaLite) * 1.6 (default markup) = 16
    expect(body.tiers.every((tier) => tier.price === 16)).toBe(true);
  });

  it("keeps the single-quantity response shape for backward compatibility", async () => {
    const response = await POST(
      request({ productId: 1, variantId: "2", optionIds: [4], quantity: 250 })
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      tiers?: unknown;
      quantity: number;
    };
    expect(body.tiers).toBeUndefined();
    expect(body.quantity).toBe(250);
  });

  it("rejects a request that sends both quantity and quantities", async () => {
    const response = await POST(
      request({
        productId: 1,
        variantId: "2",
        optionIds: [4],
        quantity: 250,
        quantities: [250],
      })
    );
    expect(response.status).toBe(400);
  });

  it("returns 404 when the storefront flag is off", async () => {
    process.env.STOREFRONT_ENABLED = "false";
    const response = await POST(
      request({
        productId: 1,
        variantId: "2",
        optionIds: [4],
        quantities: [250],
      })
    );
    expect(response.status).toBe(404);
  });
});
