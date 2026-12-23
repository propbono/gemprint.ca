import {
  getActiveProductById,
  getPricing,
  getProductPriceRows,
} from "@/lib/payload-data";
import { fetchSinaLitePrice } from "@/lib/sinalite";
import { resetStorefrontPriceRateLimit } from "@/lib/storefront-rate-limit";
import type { Product } from "@/payload-types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

vi.mock("@/lib/payload-data", () => ({
  getActiveProductById: vi.fn(),
  getPricing: vi.fn(),
  getProductPriceRows: vi.fn(),
}));

vi.mock("@/lib/sinalite", () => ({
  fetchSinaLitePrice: vi.fn(),
  priceCacheKey: (variantId: string, optionIds: number[]) =>
    `${variantId}:${[...optionIds].sort((a, b) => a - b).join(",")}`,
  createPriceCache: () => {
    const store = new Map<string, number | null>();
    const inFlight = new Map<string, Promise<number | null>>();
    return {
      get: (key: string) => store.get(key),
      set: (key: string, value: number | null) => store.set(key, value),
      getOrFetch: async (
        key: string,
        load: () => Promise<number | null>
      ): Promise<number | null> => {
        if (store.has(key)) return store.get(key) ?? null;
        const existing = inFlight.get(key);
        if (existing) return existing;
        const pending = (async () => {
          try {
            const value = await load();
            store.set(key, value);
            return value;
          } finally {
            inFlight.delete(key);
          }
        })();
        inFlight.set(key, pending);
        return pending;
      },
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

function request(body: unknown, headers: Record<string, string> = {}) {
  return new Request("http://localhost/api/storefront/price", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  process.env.STOREFRONT_ENABLED = "true";
  resetStorefrontPriceRateLimit();
  vi.mocked(getActiveProductById).mockResolvedValue(product);
  vi.mocked(getPricing).mockResolvedValue(null);
  vi.mocked(getProductPriceRows).mockResolvedValue([]);
  vi.mocked(fetchSinaLitePrice).mockResolvedValue(10);
});

afterEach(() => {
  process.env.STOREFRONT_ENABLED = undefined;
  process.env.STOREFRONT_PRICE_RATE_LIMIT_MAX = undefined;
  process.env.STOREFRONT_PRICE_RATE_LIMIT_WINDOW_MS = undefined;
  resetStorefrontPriceRateLimit();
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

  it("collapses concurrent identical quotes into one SinaLite call", async () => {
    // A fresh variant id keeps this test off the shared mocked cache.
    const freshProduct = {
      ...product,
      sinaLiteProductId: "77",
    } as unknown as Product;
    vi.mocked(getActiveProductById).mockResolvedValue(freshProduct);

    let resolvePrice: ((price: number | null) => void) | undefined;
    vi.mocked(fetchSinaLitePrice).mockImplementation(
      () =>
        new Promise<number | null>((resolve) => {
          resolvePrice = resolve;
        })
    );

    const body = {
      productId: 1,
      variantId: "77",
      optionIds: [4],
      quantity: 250,
    };
    const first = POST(request(body));
    const second = POST(request(body));
    // Let both requests reach the single-flight cache before resolving.
    await vi.waitFor(() => expect(fetchSinaLitePrice).toHaveBeenCalled());
    resolvePrice?.(10);

    const responses = await Promise.all([first, second]);
    expect(responses.map((response) => response.status)).toEqual([200, 200]);
    expect(fetchSinaLitePrice).toHaveBeenCalledTimes(1);
  });
});

describe("storefront price route stored price matrix", () => {
  it("reads the stored row and skips the live SinaLite call", async () => {
    vi.mocked(getProductPriceRows).mockResolvedValue([
      { optionIds: [4, 10], basePrice: 12, priceOverride: null },
    ]);
    const response = await POST(
      request({ productId: 1, variantId: "2", optionIds: [4], quantity: 500 })
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      price: number;
      source: string;
    };
    // 12 × 1.6 = 19.2 → 19
    expect(body.price).toBe(19);
    expect(body.source).toBe("sinalite");
    expect(fetchSinaLitePrice).not.toHaveBeenCalled();
  });

  it("matches the stored row regardless of option-id order", async () => {
    vi.mocked(getProductPriceRows).mockResolvedValue([
      {
        optionIds: [10, 4],
        basePrice: 12,
        priceOverride: null,
      },
    ]);
    const response = await POST(
      request({ productId: 1, variantId: "2", optionIds: [4], quantity: 500 })
    );
    const body = (await response.json()) as { price: number };
    expect(body.price).toBe(19);
    expect(fetchSinaLitePrice).not.toHaveBeenCalled();
  });

  it("uses priceOverride as the final retail price without markup", async () => {
    vi.mocked(getProductPriceRows).mockResolvedValue([
      { optionIds: [4, 9], basePrice: 12, priceOverride: 25.5 },
    ]);
    const response = await POST(
      request({ productId: 1, variantId: "2", optionIds: [4], quantity: 250 })
    );
    const body = (await response.json()) as { price: number };
    expect(body.price).toBe(25.5);
    expect(fetchSinaLitePrice).not.toHaveBeenCalled();
  });

  it("falls back to the live SinaLite quote when no stored row matches", async () => {
    // A fresh variant id keeps this test off the shared mocked price cache.
    const freshProduct = {
      ...product,
      sinaLiteProductId: "91",
    } as unknown as Product;
    vi.mocked(getActiveProductById).mockResolvedValue(freshProduct);
    vi.mocked(getProductPriceRows).mockResolvedValue([
      { optionIds: [99, 99], basePrice: 5, priceOverride: null },
    ]);
    const response = await POST(
      request({ productId: 1, variantId: "91", optionIds: [4], quantity: 250 })
    );
    const body = (await response.json()) as { price: number };
    expect(body.price).toBe(16);
    expect(fetchSinaLitePrice).toHaveBeenCalledTimes(1);
  });

  it("applies the product markup to stored basePrice when set", async () => {
    const markedUpProduct = {
      ...product,
      id: 88,
      markup: 2,
    } as unknown as Product;
    vi.mocked(getActiveProductById).mockResolvedValue(markedUpProduct);
    vi.mocked(getProductPriceRows).mockResolvedValue([
      { optionIds: [4, 9], basePrice: 10, priceOverride: null },
    ]);
    const response = await POST(
      request({ productId: 88, variantId: "2", optionIds: [4], quantity: 250 })
    );
    const body = (await response.json()) as { price: number };
    expect(body.price).toBe(20);
  });
});

describe("storefront price route rate limiting", () => {
  const body = {
    productId: 1,
    variantId: "2",
    optionIds: [4],
    quantity: 250,
  };

  it("returns 429 with Retry-After once a client exceeds the limit", async () => {
    process.env.STOREFRONT_PRICE_RATE_LIMIT_MAX = "1";
    const headers = { "x-forwarded-for": "203.0.113.10" };

    const first = await POST(request(body, headers));
    expect(first.status).toBe(200);

    const throttled = await POST(request(body, headers));
    expect(throttled.status).toBe(429);
    const retryAfter = throttled.headers.get("Retry-After");
    expect(retryAfter).not.toBeNull();
    expect(Number(retryAfter)).toBeGreaterThanOrEqual(1);
    const payload = (await throttled.json()) as { error: string };
    expect(payload.error).toBe("too many requests");
  });

  it("counts a batch quote as a single request", async () => {
    process.env.STOREFRONT_PRICE_RATE_LIMIT_MAX = "1";
    const headers = { "x-forwarded-for": "203.0.113.11" };
    const batch = await POST(
      request({ ...body, quantity: undefined, quantities: [250, 500] }, headers)
    );
    expect(batch.status).toBe(200);
    const next = await POST(request(body, headers));
    expect(next.status).toBe(429);
  });

  it("isolates clients by the first x-forwarded-for hop", async () => {
    process.env.STOREFRONT_PRICE_RATE_LIMIT_MAX = "1";
    const first = await POST(
      request(body, { "x-forwarded-for": "203.0.113.20, 10.0.0.1" })
    );
    expect(first.status).toBe(200);
    expect(
      (
        await POST(
          request(body, { "x-forwarded-for": "203.0.113.21, 10.0.0.1" })
        )
      ).status
    ).toBe(200);
    expect(
      (
        await POST(
          request(body, { "x-forwarded-for": "203.0.113.20, 10.0.0.2" })
        )
      ).status
    ).toBe(429);
  });

  it("throttles malformed requests too", async () => {
    process.env.STOREFRONT_PRICE_RATE_LIMIT_MAX = "1";
    const headers = { "x-real-ip": "203.0.113.30" };
    const malformed = await POST(
      new Request("http://localhost/api/storefront/price", {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: "not json",
      })
    );
    expect(malformed.status).toBe(400);
    const next = await POST(request(body, headers));
    expect(next.status).toBe(429);
  });

  it("still returns 404 with the flag off before counting a request", async () => {
    process.env.STOREFRONT_ENABLED = "false";
    process.env.STOREFRONT_PRICE_RATE_LIMIT_MAX = "1";
    const headers = { "x-forwarded-for": "203.0.113.40" };
    expect((await POST(request(body, headers))).status).toBe(404);
    expect((await POST(request(body, headers))).status).toBe(404);
  });
});
