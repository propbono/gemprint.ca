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

  it("evicts the least-recently-used entry when the size cap is reached", () => {
    const cache = createPriceCache(10_000, 2);
    cache.set("a", 1, 0);
    cache.set("b", 2, 0);
    // Reading "a" makes it the most recently used, so "b" is the next to go.
    expect(cache.get("a", 1)).toBe(1);
    cache.set("c", 3, 1);
    expect(cache.size()).toBe(2);
    expect(cache.get("a", 2)).toBe(1);
    expect(cache.get("c", 2)).toBe(3);
    expect(cache.get("b", 2)).toBeUndefined();
  });

  it("stays bounded under a stream of unique keys", () => {
    const cache = createPriceCache(10_000, 3);
    for (let i = 0; i < 10; i += 1) {
      cache.set(`key-${i}`, i, 0);
    }
    expect(cache.size()).toBe(3);
  });
});

describe("createPriceCache single-flight", () => {
  function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((res) => {
      resolve = res;
    });
    return { promise, resolve };
  }

  it("calls the loader once for concurrent identical misses", async () => {
    const cache = createPriceCache(10_000);
    const gate = deferred<number | null>();
    const load = vi.fn(() => gate.promise);

    const first = cache.getOrFetch("k", load, 0);
    const second = cache.getOrFetch("k", load, 0);
    const third = cache.getOrFetch("k", load, 0);
    expect(cache.inFlightSize()).toBe(1);

    gate.resolve(10);
    expect(await Promise.all([first, second, third])).toEqual([10, 10, 10]);
    expect(load).toHaveBeenCalledTimes(1);
    expect(cache.get("k", 1)).toBe(10);
    expect(cache.inFlightSize()).toBe(0);
  });

  it("serves cache hits without calling the loader", async () => {
    const cache = createPriceCache(10_000);
    cache.set("k", 16, 0);
    const load = vi.fn(async () => 99);
    expect(await cache.getOrFetch("k", load, 1)).toBe(16);
    expect(load).not.toHaveBeenCalled();
  });

  it("caches null results and dedupes them too", async () => {
    const cache = createPriceCache(10_000);
    const load = vi.fn(async () => null);
    expect(await cache.getOrFetch("k", load, 0)).toBeNull();
    expect(await cache.getOrFetch("k", load, 1)).toBeNull();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("reloads once an entry expires", async () => {
    const cache = createPriceCache(1_000);
    const load = vi.fn(async () => 7);
    expect(await cache.getOrFetch("k", load, 0)).toBe(7);
    expect(await cache.getOrFetch("k", load, 500)).toBe(7);
    expect(load).toHaveBeenCalledTimes(1);
    expect(await cache.getOrFetch("k", load, 1_500)).toBe(7);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("allows separate keys to load concurrently", async () => {
    const cache = createPriceCache(10_000);
    const first = deferred<number | null>();
    const second = deferred<number | null>();
    const loadA = vi.fn(() => first.promise);
    const loadB = vi.fn(() => second.promise);
    const a = cache.getOrFetch("a", loadA, 0);
    const b = cache.getOrFetch("b", loadB, 0);
    expect(cache.inFlightSize()).toBe(2);
    first.resolve(1);
    second.resolve(2);
    expect(await Promise.all([a, b])).toEqual([1, 2]);
  });

  it("clears the in-flight entry when the loader throws so a retry works", async () => {
    const cache = createPriceCache(10_000);
    const failing = vi.fn(async () => {
      throw new Error("boom");
    });
    await expect(cache.getOrFetch("k", failing, 0)).rejects.toThrow("boom");
    expect(cache.inFlightSize()).toBe(0);
    const load = vi.fn(async () => 5);
    expect(await cache.getOrFetch("k", load, 1)).toBe(5);
  });
});

describe("priceCacheKey", () => {
  it("is order-independent for the same option ids", () => {
    expect(priceCacheKey("2", [3, 1, 2])).toBe(priceCacheKey("2", [1, 2, 3]));
  });
});
