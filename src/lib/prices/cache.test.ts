// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PRICE_CACHE_TTL_SECONDS,
  bumpPriceRowsVersion,
  priceRowsCacheKey,
  priceRowsVersionKey,
  sharedPriceRowsCache,
  withPriceCacheTimeout,
} from "./cache";

type FetchCall = { url: string; init: RequestInit };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function hangingFetch() {
  return (_url: string, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal;
      if (!signal) {
        reject(new Error("missing abort signal"));
        return;
      }
      if (signal.aborted) {
        reject(new Error("aborted"));
        return;
      }
      signal.addEventListener("abort", () => reject(new Error("aborted")), {
        once: true,
      });
    });
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.stubEnv("KV_REST_API_URL", "https://kv.example.test");
  vi.stubEnv("KV_REST_API_TOKEN", "test-token");
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Upstash shared price rows cache", () => {
  it("reads the version key then the versioned map and returns cached rows", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ result: "4" }))
      .mockResolvedValueOnce(
        jsonResponse({
          result: JSON.stringify([
            { id: 1, optionIds: [4, 9], basePrice: 10, priceOverride: null },
          ]),
        })
      );

    const lookup = await sharedPriceRowsCache.lookup(7);

    expect(lookup).toEqual({
      hit: true,
      rows: [{ id: 1, optionIds: [4, 9], basePrice: 10, priceOverride: null }],
    });
    const commands = fetchMock.mock.calls.map((call) =>
      JSON.parse(String((call[1] as RequestInit).body))
    );
    expect(commands).toEqual([
      ["GET", priceRowsVersionKey(7)],
      ["GET", priceRowsCacheKey(7, "4")],
    ]);
    expect(commands[0]).toEqual(["GET", "prices:version:7"]);
    expect(commands[1]).toEqual(["GET", "prices:7:v4"]);
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).authorization).toBe(
      "Bearer test-token"
    );
  });

  it("uses version 0 when no version key exists yet", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ result: null }))
      .mockResolvedValueOnce(jsonResponse({ result: null }));

    const lookup = await sharedPriceRowsCache.lookup(7);

    expect(lookup).toEqual({ hit: false, version: "0" });
    const second = JSON.parse(
      String((fetchMock.mock.calls[1][1] as RequestInit).body)
    );
    expect(second).toEqual(["GET", "prices:7:v0"]);
  });

  it("treats malformed cached data as a miss and keeps the observed version", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ result: "2" }))
      .mockResolvedValueOnce(jsonResponse({ result: "not-json" }));

    await expect(sharedPriceRowsCache.lookup(7)).resolves.toEqual({
      hit: false,
      version: "2",
    });
  });

  it("stores rows as JSON under the observed version with the 1h TTL", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ result: "OK" }));
    const rows = [
      {
        id: 1,
        optionIds: [4, 9],
        basePrice: 10,
        priceOverride: null,
        fetchedAt: "2026-01-10T00:00:00.000Z",
      },
    ];

    await sharedPriceRowsCache.store(7, "3", rows);

    const command = JSON.parse(
      String((fetchMock.mock.calls[0][1] as RequestInit).body)
    );
    expect(command).toEqual([
      "SET",
      "prices:7:v3",
      JSON.stringify(rows),
      "EX",
      PRICE_CACHE_TTL_SECONDS,
    ]);
    expect(PRICE_CACHE_TTL_SECONDS).toBe(3600);
  });

  it("bumps the product version key with INCR", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ result: 5 }));

    await bumpPriceRowsVersion(7);

    const command = JSON.parse(
      String((fetchMock.mock.calls[0][1] as RequestInit).body)
    );
    expect(command).toEqual(["INCR", "prices:version:7"]);
  });

  it("is a silent no-op when KV_REST_API_URL / TOKEN are unset", async () => {
    vi.stubEnv("KV_REST_API_URL", "");
    vi.stubEnv("KV_REST_API_TOKEN", "");

    await expect(sharedPriceRowsCache.lookup(7)).resolves.toEqual({
      hit: false,
      version: null,
    });
    await sharedPriceRowsCache.store(7, "0", []);
    await bumpPriceRowsVersion(7);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("degrades gracefully on HTTP errors, Upstash errors and network failures", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ result: 1 }));
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ error: "WRONGPASS invalid or missing auth token" }, 401)
    );
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(sharedPriceRowsCache.lookup(7)).resolves.toEqual({
      hit: false,
      version: "1",
    });

    fetchMock.mockRejectedValue(new Error("network down"));
    await expect(sharedPriceRowsCache.lookup(8)).resolves.toEqual({
      hit: false,
      version: null,
    });
    await expect(
      sharedPriceRowsCache.store(7, "0", [])
    ).resolves.toBeUndefined();
    await expect(bumpPriceRowsVersion(7)).resolves.toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
  });

  it("shares one cache timeout budget across lookup and store", async () => {
    const hang = hangingFetch();
    let calls = 0;
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      calls += 1;
      if (calls === 1) return Promise.resolve(jsonResponse({ result: "1" }));
      return hang(url, init);
    });

    const lookup = await withPriceCacheTimeout(async () => {
      const result = await sharedPriceRowsCache.lookup(7);
      await sharedPriceRowsCache.store(
        7,
        result.hit ? "0" : (result.version ?? "0"),
        []
      );
      return result;
    }, 25);

    expect(lookup).toEqual({ hit: false, version: "1" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("skips later cache calls after the shared budget is exhausted", async () => {
    fetchMock.mockImplementation(hangingFetch());

    await withPriceCacheTimeout(async () => {
      await expect(sharedPriceRowsCache.lookup(7)).resolves.toEqual({
        hit: false,
        version: null,
      });
      await expect(bumpPriceRowsVersion(7)).resolves.toBeUndefined();
    }, 25);

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not spend the cache budget on non-cache work between calls", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ result: 5 }));

    await withPriceCacheTimeout(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40));
      await bumpPriceRowsVersion(7);
    }, 20);

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
