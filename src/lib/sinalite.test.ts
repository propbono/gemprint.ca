import { describe, expect, it, vi } from "vitest";
import {
  createPriceCache,
  fetchSinaLitePrice,
  priceCacheKey,
} from "./sinalite";

describe("fetchSinaLitePrice", () => {
  it("returns the numeric price on success", async () => {
    const fetchFn = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ price: 12.34 }),
    }));
    const price = await fetchSinaLitePrice(
      "2",
      [1, 2],
      fetchFn as unknown as typeof fetch
    );
    expect(price).toBe(12.34);
  });

  it("returns null when the engine has no price for the combination", async () => {
    const fetchFn = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ error: "N/A" }),
    }));
    const price = await fetchSinaLitePrice(
      "2",
      [1],
      fetchFn as unknown as typeof fetch
    );
    expect(price).toBeNull();
  });

  it("returns null when SinaLite is unreachable", async () => {
    const fetchFn = vi.fn(async () => {
      throw new Error("down");
    });
    const price = await fetchSinaLitePrice(
      "2",
      [1],
      fetchFn as unknown as typeof fetch
    );
    expect(price).toBeNull();
  });
});

describe("createPriceCache", () => {
  it("returns cached values within the TTL", () => {
    const cache = createPriceCache(1000);
    cache.set("key", 10, 0);
    expect(cache.get("key", 500)).toBe(10);
  });

  it("expires entries after the TTL", () => {
    const cache = createPriceCache(1000);
    cache.set("key", 10, 0);
    expect(cache.get("key", 1500)).toBeUndefined();
  });

  it("caches null for on-request results", () => {
    const cache = createPriceCache(1000);
    cache.set("key", null, 0);
    expect(cache.get("key", 0)).toBeNull();
  });
});

describe("priceCacheKey", () => {
  it("is order-independent for the same option ids", () => {
    expect(priceCacheKey("2", [3, 1, 2])).toBe(priceCacheKey("2", [1, 2, 3]));
  });
});
