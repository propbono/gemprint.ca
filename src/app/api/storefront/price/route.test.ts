import { getActiveProductById, getPricing } from "@/lib/payload-data";
import { resolveCombinationRetailPrice } from "@/lib/prices/quote";
import { resetStorefrontPriceRateLimit } from "@/lib/storefront-rate-limit";
import type { Product } from "@/payload-types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

vi.mock("@/lib/payload-data", () => ({
  getActiveProductById: vi.fn(),
  getPricing: vi.fn(),
}));

vi.mock("@/lib/prices/quote", () => ({
  resolveCombinationRetailPrice: vi.fn(),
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
  vi.mocked(resolveCombinationRetailPrice).mockResolvedValue({
    price: 16,
    source: "sina",
    recorded: true,
  });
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
    expect(body.tiers.every((tier) => tier.price === 16)).toBe(true);
    // One quote-service call per quantity tier.
    expect(resolveCombinationRetailPrice).toHaveBeenCalledTimes(2);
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

describe("storefront price route write-through quote", () => {
  it("serves the quote-service retail price with the sinalite source", async () => {
    const response = await POST(
      request({ productId: 1, variantId: "2", optionIds: [4], quantity: 250 })
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { price: number; source: string };
    expect(body.price).toBe(16);
    expect(body.source).toBe("sinalite");
  });

  it("maps an unpriceable quote to on-request", async () => {
    vi.mocked(resolveCombinationRetailPrice).mockResolvedValue({
      price: null,
      source: null,
    });
    const response = await POST(
      request({ productId: 1, variantId: "2", optionIds: [4], quantity: 250 })
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      price: number | null;
      source: string;
      onRequest: boolean;
    };
    expect(body.price).toBeNull();
    expect(body.source).toBe("on-request");
    expect(body.onRequest).toBe(true);
  });

  it("passes the product markup and pricing cadence through to the service", async () => {
    const markedUpProduct = {
      ...product,
      id: 88,
      markup: 2,
    } as unknown as Product;
    vi.mocked(getActiveProductById).mockResolvedValue(markedUpProduct);
    vi.mocked(getPricing).mockResolvedValue({
      defaultMarkup: 1.8,
      priceRefreshDays: "3",
    } as never);

    await POST(
      request({ productId: 88, variantId: "2", optionIds: [4], quantity: 250 })
    );

    expect(resolveCombinationRetailPrice).toHaveBeenCalledWith(
      expect.objectContaining({
        product: { id: 88, sinaLiteProductId: "2" },
        markup: 2,
        priceRefreshDays: "3",
      })
    );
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
