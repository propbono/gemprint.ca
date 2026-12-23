import type { Payload } from "payload";
import { describe, expect, it, vi } from "vitest";
import {
  SinaLiteVariantsError,
  evaluateRefreshCadence,
  fetchSinaLiteVariants,
  parseOptionIds,
  refreshProductPrices,
  resolvePriceRefreshDays,
  selectSpotCheckRows,
} from "./refresh";

type FakeProduct = {
  id: number;
  active?: boolean;
  sinaLiteProductId?: string | null;
};

type FakePriceRow = {
  id: number;
  product: number;
  key: string;
  basePrice: number;
  priceOverride?: number | null;
  manuallyEdited?: boolean;
  optionIds?: unknown;
  fetchedAt?: string | null;
};

function createFakePayload({
  products = [],
  pricing = {},
  priceRows = [],
}: {
  products?: FakeProduct[];
  pricing?: Record<string, unknown>;
  priceRows?: FakePriceRow[];
}) {
  let nextPriceId =
    priceRows.reduce((max, row) => Math.max(max, row.id), 0) + 1;
  const state = {
    pricing: { ...pricing },
    priceRows: priceRows.map((row) => ({ ...row })),
  };
  const findGlobal = vi.fn(async () => ({ ...state.pricing }));
  const updateGlobal = vi.fn(
    async ({ data }: { data: Record<string, unknown> }) => {
      Object.assign(state.pricing, data);
      return state.pricing;
    }
  );

  const find = vi.fn(
    async ({
      collection,
      where,
    }: {
      collection: string;
      where?: Record<string, unknown>;
    }) => {
      if (collection === "products") {
        const conditions = ((where as { and?: unknown[] })?.and ??
          []) as Record<string, Record<string, unknown>>[];
        const greater = conditions.find((c) => c.id && "greater_than" in c.id)
          ?.id.greater_than;
        const docs = products
          .filter((product) => product.active === true)
          .filter(
            (product) =>
              typeof product.sinaLiteProductId === "string" &&
              product.sinaLiteProductId.trim() !== ""
          )
          .filter(
            (product) => typeof greater !== "number" || product.id > greater
          )
          .sort((a, b) => a.id - b.id);
        return { docs };
      }
      if (collection === "product-prices") {
        const productId = (
          where as { product?: { equals?: number } } | undefined
        )?.product?.equals;
        return {
          docs: state.priceRows
            .filter((row) => row.product === productId)
            .map((row) => ({ ...row })),
        };
      }
      return { docs: [] };
    }
  );

  const create = vi.fn(
    async ({
      collection,
      data,
    }: {
      collection: string;
      data: Record<string, unknown>;
    }) => {
      if (collection !== "product-prices") return { id: 0 };
      const product = Number(data.product);
      const key = String(data.key);
      if (
        state.priceRows.some(
          (row) => row.product === product && row.key === key
        )
      ) {
        throw new Error("duplicate (product, key)");
      }
      const doc: FakePriceRow = {
        id: nextPriceId++,
        product,
        key,
        basePrice: Number(data.basePrice),
        priceOverride: (data.priceOverride as number | null) ?? null,
        manuallyEdited: (data.manuallyEdited as boolean) ?? false,
        optionIds: data.optionIds,
        fetchedAt: (data.fetchedAt as string | null) ?? null,
      };
      state.priceRows.push(doc);
      return { ...doc };
    }
  );

  const update = vi.fn(
    async ({
      collection,
      id,
      data,
    }: {
      collection: string;
      id: number;
      data: Record<string, unknown>;
    }) => {
      if (collection !== "product-prices") return { id };
      const row = state.priceRows.find((candidate) => candidate.id === id);
      if (!row) throw new Error("row not found");
      Object.assign(row, data);
      // Mirror the collection hook: manuallyEdited derives from priceOverride.
      if ("priceOverride" in data) {
        row.manuallyEdited = data.priceOverride != null;
      }
      return { ...row };
    }
  );

  const payload = {
    findGlobal,
    updateGlobal,
    find,
    create,
    update,
  } as unknown as Payload;

  return { payload, state, findGlobal, updateGlobal, find, create, update };
}

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

/** A fetch mock routing GET /variants vs POST /price. */
function sinaliteFetch({
  matrixByVariant,
  enginePrice = (key: string) => {
    const match = matrixByVariant.get("2")?.find((row) => row.key === key);
    return match?.price ?? null;
  },
}: {
  matrixByVariant: Map<string, { key: string; price: number }[]>;
  enginePrice?: (key: string, variantId: string) => number | null;
}) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const variantsMatch = url.match(/\/variants\/([^/]+)\/(\d+)$/);
    if (variantsMatch) {
      const rows = matrixByVariant.get(variantsMatch[1]) ?? [];
      const offset = Number(variantsMatch[2]);
      return jsonResponse(rows.slice(offset, offset + 2));
    }
    if (url.includes("/price/") && init?.method === "POST") {
      const variantId = url.split("/price/")[1].split("/")[0];
      const body = JSON.parse(String(init.body)) as {
        productOptions: number[];
      };
      const key = body.productOptions.join("-");
      const price = enginePrice(key, variantId);
      return jsonResponse(price == null ? { error: "N/A" } : { price });
    }
    return jsonResponse({}, 404);
  }) as unknown as typeof fetch;
}

describe("resolvePriceRefreshDays", () => {
  it("accepts 1, 3 and 7 (numbers or strings) and defaults to 1", () => {
    expect(resolvePriceRefreshDays("1")).toBe(1);
    expect(resolvePriceRefreshDays("3")).toBe(3);
    expect(resolvePriceRefreshDays(7)).toBe(7);
    expect(resolvePriceRefreshDays(undefined)).toBe(1);
    expect(resolvePriceRefreshDays("30")).toBe(1);
    expect(resolvePriceRefreshDays(null)).toBe(1);
  });
});

describe("parseOptionIds", () => {
  it("splits a SinaLite option key into numeric ids", () => {
    expect(parseOptionIds("4-5-30-79-93-540")).toEqual([4, 5, 30, 79, 93, 540]);
  });
});

describe("evaluateRefreshCadence", () => {
  const now = new Date("2026-01-10T07:00:00.000Z");

  it("is due when no previous refresh is recorded", () => {
    const result = evaluateRefreshCadence({
      now,
      lastRefreshAt: null,
      refreshDays: "1",
    });
    expect(result.due).toBe(true);
  });

  it("is not due within the 1-day cadence and due after it", () => {
    expect(
      evaluateRefreshCadence({
        now,
        lastRefreshAt: "2026-01-09T08:00:00.000Z",
        refreshDays: "1",
      }).due
    ).toBe(false);
    expect(
      evaluateRefreshCadence({
        now,
        lastRefreshAt: "2026-01-09T06:00:00.000Z",
        refreshDays: "1",
      }).due
    ).toBe(true);
  });

  it("is due when the cron time lands a few ms before the exact next-due instant", () => {
    const result = evaluateRefreshCadence({
      now: new Date("2026-01-10T07:00:00.000Z"),
      lastRefreshAt: "2026-01-09T07:00:00.250Z",
      refreshDays: "1",
    });
    expect(result.due).toBe(true);
  });

  it("honours the 3-day and 7-day cadences", () => {
    const twoDaysAgo = "2026-01-08T07:00:00.000Z";
    const sixDaysAgo = "2026-01-04T07:00:00.000Z";
    const eightDaysAgo = "2026-01-02T07:00:00.000Z";
    expect(
      evaluateRefreshCadence({
        now,
        lastRefreshAt: twoDaysAgo,
        refreshDays: "3",
      }).due
    ).toBe(false);
    expect(
      evaluateRefreshCadence({
        now,
        lastRefreshAt: sixDaysAgo,
        refreshDays: "3",
      }).due
    ).toBe(true);
    expect(
      evaluateRefreshCadence({
        now,
        lastRefreshAt: sixDaysAgo,
        refreshDays: "7",
      }).due
    ).toBe(false);
    expect(
      evaluateRefreshCadence({
        now,
        lastRefreshAt: eightDaysAgo,
        refreshDays: "7",
      }).due
    ).toBe(true);
  });

  it("treats an invalid last-refresh date as due", () => {
    expect(
      evaluateRefreshCadence({
        now,
        lastRefreshAt: "not-a-date",
        refreshDays: "7",
      }).due
    ).toBe(true);
  });
});

describe("fetchSinaLiteVariants", () => {
  it("paginates until a short page and sends the user-agent header", async () => {
    const rows = [
      { key: "1-2", price: 1.1 },
      { key: "1-3", price: 2.2 },
      { key: "1-4", price: 3.3 },
      { key: "1-5", price: 4.4 },
      { key: "1-6", price: 5.5 },
    ];
    const fetchFn = vi.fn(
      async (input: RequestInfo | URL, _init?: RequestInit) => {
        const offset = Number(String(input).split("/").pop());
        return jsonResponse(rows.slice(offset, offset + 2));
      }
    );

    const result = await fetchSinaLiteVariants("2", fetchFn as never, {
      pageSize: 2,
    });

    expect(result).toHaveLength(5);
    expect(result.map((row) => row.key)).toEqual(rows.map((row) => row.key));
    expect(fetchFn).toHaveBeenCalledTimes(3);
    const urls = fetchFn.mock.calls.map(([input]) => String(input));
    expect(urls).toEqual([
      "https://liveapi.sinalite.com/variants/2/0",
      "https://liveapi.sinalite.com/variants/2/2",
      "https://liveapi.sinalite.com/variants/2/4",
    ]);
    for (const [, init] of fetchFn.mock.calls) {
      const headers = init?.headers as Record<string, string>;
      expect(headers["user-agent"]).toContain("gemprint");
    }
  });

  it("stops paginating when the API repeats the same page", async () => {
    const page = [
      { key: "1-2", price: 1.1 },
      { key: "1-3", price: 2.2 },
    ];
    const fetchFn = vi.fn(async () => jsonResponse(page));

    const result = await fetchSinaLiteVariants("2", fetchFn as never, {
      pageSize: 2,
    });

    expect(result).toHaveLength(2);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("invokes onTruncated when a full page repeats with no new keys", async () => {
    const page = [
      { key: "1-2", price: 1.1 },
      { key: "1-3", price: 2.2 },
    ];
    const fetchFn = vi.fn(async () => jsonResponse(page));
    const onTruncated = vi.fn();

    const result = await fetchSinaLiteVariants("2", fetchFn as never, {
      pageSize: 2,
      onTruncated,
    });

    expect(result).toHaveLength(2);
    expect(onTruncated).toHaveBeenCalledTimes(1);
    expect(onTruncated).toHaveBeenCalledWith({ variantId: "2", offset: 2 });
  });

  it("throws a typed http error on non-2xx", async () => {
    const fetchFn = vi.fn(async () => jsonResponse({}, 403));
    await expect(
      fetchSinaLiteVariants("2", fetchFn as never)
    ).rejects.toMatchObject({
      name: "SinaLiteVariantsError",
      kind: "http",
      status: 403,
    });
  });

  it("throws a typed invalid_json error on bad JSON", async () => {
    const fetchFn = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError("bad json");
      },
    }));
    await expect(
      fetchSinaLiteVariants("2", fetchFn as never)
    ).rejects.toMatchObject({ kind: "invalid_json" });
  });

  it("throws a typed invalid_shape error on a bad payload", async () => {
    const notArray = vi.fn(async () => jsonResponse({ nope: true }));
    await expect(
      fetchSinaLiteVariants("2", notArray as never)
    ).rejects.toMatchObject({ kind: "invalid_shape" });

    const missingPrice = vi.fn(async () =>
      jsonResponse([{ key: "1-2", price: "abc" }])
    );
    await expect(
      fetchSinaLiteVariants("2", missingPrice as never)
    ).rejects.toMatchObject({ kind: "invalid_shape" });
  });

  it("throws a typed timeout error when the request aborts", async () => {
    const fetchFn = vi.fn(
      (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            const error = new Error("aborted");
            error.name = "AbortError";
            reject(error);
          });
        })
    );
    await expect(
      fetchSinaLiteVariants("2", fetchFn as never, { timeoutMs: 5 })
    ).rejects.toBeInstanceOf(SinaLiteVariantsError);
    await expect(
      fetchSinaLiteVariants("2", fetchFn as never, { timeoutMs: 5 })
    ).rejects.toMatchObject({ kind: "timeout" });
  });

  it("wraps a network failure as a typed error", async () => {
    const fetchFn = vi.fn(async () => {
      throw new TypeError("network down");
    });
    await expect(
      fetchSinaLiteVariants("2", fetchFn as never)
    ).rejects.toMatchObject({ kind: "network" });
  });
});

describe("selectSpotCheckRows", () => {
  it("returns everything when the matrix is small", () => {
    const rows = [
      { key: "a", price: 1 },
      { key: "b", price: 2 },
    ];
    expect(selectSpotCheckRows(rows, 3)).toEqual(rows);
  });

  it("spreads the sample across the matrix", () => {
    const rows = Array.from({ length: 10 }, (_, index) => ({
      key: `k${index}`,
      price: index,
    }));
    expect(selectSpotCheckRows(rows, 3).map((row) => row.key)).toEqual([
      "k0",
      "k5",
      "k9",
    ]);
  });

  it("returns nothing for an empty matrix", () => {
    expect(selectSpotCheckRows([], 3)).toEqual([]);
  });
});

describe("refreshProductPrices", () => {
  const matrix = new Map<string, { key: string; price: number }[]>([
    [
      "2",
      [
        { key: "4-9-30-79", price: 18.6 },
        { key: "4-12-30-79", price: 21.9 },
      ],
    ],
    [
      "7",
      [
        { key: "5-9-31-79", price: 20.5 },
        { key: "5-12-31-79", price: 24.25 },
      ],
    ],
  ]);

  it("skips without calling SinaLite when the cadence is not due", async () => {
    const fake = createFakePayload({
      products: [{ id: 1, active: true, sinaLiteProductId: "2" }],
      pricing: {
        priceRefreshDays: "3",
        lastPriceRefreshAt: "2026-01-09T07:00:00.000Z",
      },
    });
    const fetchFn = sinaliteFetch({ matrixByVariant: matrix });

    const result = await refreshProductPrices({
      now: new Date("2026-01-10T07:00:00.000Z"),
      fetchFn,
      payload: fake.payload,
    });

    expect(result).toMatchObject({ skipped: true });
    expect(fetchFn).not.toHaveBeenCalled();
    expect(fake.find).not.toHaveBeenCalled();
  });

  it("runs when due and inserts rows with the matrix prices", async () => {
    const fake = createFakePayload({
      products: [
        { id: 1, active: true, sinaLiteProductId: "2" },
        { id: 2, active: true, sinaLiteProductId: "7" },
      ],
      pricing: { priceRefreshDays: "1", lastPriceRefreshAt: null },
    });
    const fetchFn = sinaliteFetch({ matrixByVariant: matrix });
    const now = new Date("2026-01-10T07:00:00.000Z");

    const result = await refreshProductPrices({
      now,
      fetchFn,
      payload: fake.payload,
    });

    expect(result).toMatchObject({
      skipped: false,
      completed: true,
      productsProcessed: 2,
      rowsUpserted: 4,
      rowsCreated: 4,
      rowsUpdated: 0,
      mismatches: 0,
      errors: 0,
      cursor: null,
      lastPriceRefreshAt: now.toISOString(),
    });
    expect(fake.state.priceRows).toHaveLength(4);
    expect(fake.state.priceRows[0]).toMatchObject({
      product: 1,
      key: "4-9-30-79",
      basePrice: 18.6,
      optionIds: [4, 9, 30, 79],
      fetchedAt: now.toISOString(),
    });
    expect(fake.state.pricing).toMatchObject({
      priceRefreshCursor: null,
      lastPriceRefreshAt: now.toISOString(),
    });
    expect(String(fake.state.pricing.lastPriceRefreshSummary)).toContain(
      "2 product(s) processed, 4 row(s) upserted, 0 spot-check mismatch(es)"
    );
  });

  it("force runs even when the cadence is not due", async () => {
    const fake = createFakePayload({
      products: [{ id: 1, active: true, sinaLiteProductId: "2" }],
      pricing: {
        priceRefreshDays: "7",
        lastPriceRefreshAt: "2026-01-09T07:00:00.000Z",
      },
    });
    const fetchFn = sinaliteFetch({ matrixByVariant: matrix });

    const result = await refreshProductPrices({
      force: true,
      now: new Date("2026-01-10T07:00:00.000Z"),
      fetchFn,
      payload: fake.payload,
    });

    expect(result).toMatchObject({ skipped: false, completed: true });
    expect(fetchFn).toHaveBeenCalled();
  });

  it("updates existing rows in place, never duplicates (product,key), and keeps an operator override", async () => {
    const fake = createFakePayload({
      products: [{ id: 1, active: true, sinaLiteProductId: "2" }],
      pricing: { priceRefreshDays: "1" },
      priceRows: [
        {
          id: 10,
          product: 1,
          key: "4-9-30-79",
          basePrice: 17.0,
          priceOverride: 49.99,
          manuallyEdited: true,
          optionIds: [4, 9, 30, 79],
          fetchedAt: "2026-01-01T00:00:00.000Z",
        },
      ],
    });
    const fetchFn = sinaliteFetch({ matrixByVariant: matrix });
    const now = new Date("2026-01-10T07:00:00.000Z");

    const result = await refreshProductPrices({
      force: true,
      now,
      fetchFn,
      payload: fake.payload,
    });

    expect(result).toMatchObject({
      rowsCreated: 1,
      rowsUpdated: 1,
      rowsUpserted: 2,
    });
    expect(fake.state.priceRows).toHaveLength(2);
    const overridden = fake.state.priceRows.find((row) => row.id === 10);
    expect(overridden).toMatchObject({
      basePrice: 18.6,
      priceOverride: 49.99,
      manuallyEdited: true,
      fetchedAt: now.toISOString(),
    });
    // The refresh update payload never carries the override fields.
    const updateData = fake.update.mock.calls[0][0].data;
    expect(updateData).not.toHaveProperty("priceOverride");
    expect(updateData).not.toHaveProperty("manuallyEdited");
  });

  it("ignores inactive products and products without a SinaLite id", async () => {
    const fake = createFakePayload({
      products: [
        { id: 1, active: false, sinaLiteProductId: "2" },
        { id: 2, active: true, sinaLiteProductId: null },
        { id: 3, active: true, sinaLiteProductId: "7" },
      ],
      pricing: {},
    });
    const fetchFn = sinaliteFetch({ matrixByVariant: matrix });

    const result = await refreshProductPrices({
      force: true,
      fetchFn,
      payload: fake.payload,
    });

    expect(result).toMatchObject({ productsProcessed: 1, rowsUpserted: 2 });
  });

  it("stops on the time budget and persists a cursor for the next run", async () => {
    const fake = createFakePayload({
      products: [
        { id: 1, active: true, sinaLiteProductId: "2" },
        { id: 2, active: true, sinaLiteProductId: "7" },
      ],
      pricing: {},
    });
    const fetchFn = sinaliteFetch({ matrixByVariant: matrix });

    const first = await refreshProductPrices({
      force: true,
      timeBudgetMs: 0,
      fetchFn,
      payload: fake.payload,
    });

    expect(first).toMatchObject({
      skipped: false,
      completed: false,
      productsProcessed: 1,
      cursor: "1",
      lastPriceRefreshAt: null,
    });
    expect(fake.state.pricing.priceRefreshCursor).toBe("1");
    expect(fake.state.pricing.lastPriceRefreshAt).toBeUndefined();

    const second = await refreshProductPrices({
      force: true,
      timeBudgetMs: 40_000,
      fetchFn,
      payload: fake.payload,
    });

    expect(second).toMatchObject({
      skipped: false,
      completed: true,
      productsProcessed: 1,
      cursor: null,
    });
    expect(fake.state.pricing.priceRefreshCursor).toBeNull();
    expect(typeof fake.state.pricing.lastPriceRefreshAt).toBe("string");
    expect(fake.state.priceRows).toHaveLength(4);
  });

  it("counts spot-check mismatches without failing the run", async () => {
    const fake = createFakePayload({
      products: [{ id: 1, active: true, sinaLiteProductId: "2" }],
      pricing: {},
    });
    const fetchFn = sinaliteFetch({
      matrixByVariant: matrix,
      enginePrice: () => 99.99,
    });
    const logger = vi.fn();

    const result = await refreshProductPrices({
      force: true,
      fetchFn,
      payload: fake.payload,
      logger,
    });

    expect(result).toMatchObject({
      skipped: false,
      completed: true,
      mismatches: 2,
      errors: 0,
    });
    expect(logger).toHaveBeenCalledTimes(2);
    expect(String(logger.mock.calls[0][0])).toContain("mismatch");
    expect(String(fake.state.pricing.lastPriceRefreshSummary)).toContain(
      "2 spot-check mismatch(es)"
    );
  });

  it("reports zero mismatches when the engine agrees with the matrix", async () => {
    const fake = createFakePayload({
      products: [{ id: 1, active: true, sinaLiteProductId: "2" }],
      pricing: {},
    });
    const fetchFn = sinaliteFetch({ matrixByVariant: matrix });
    const logger = vi.fn();

    const result = await refreshProductPrices({
      force: true,
      fetchFn,
      payload: fake.payload,
      logger,
    });

    expect(result).toMatchObject({ mismatches: 0, errors: 0 });
    expect(logger).not.toHaveBeenCalled();
  });

  it("flags and counts a truncated matrix but still upserts the collected rows", async () => {
    const page = Array.from({ length: 1000 }, (_, index) => ({
      key: `1-${index}`,
      price: 1.5,
    }));
    const fake = createFakePayload({
      products: [{ id: 1, active: true, sinaLiteProductId: "2" }],
      pricing: {},
    });
    const fetchFn = vi.fn(async () =>
      jsonResponse(page)
    ) as unknown as typeof fetch;
    const logger = vi.fn();

    const result = await refreshProductPrices({
      force: true,
      fetchFn,
      payload: fake.payload,
      logger,
    });

    expect(result).toMatchObject({
      skipped: false,
      completed: true,
      truncatedMatrices: 1,
      rowsUpserted: 1000,
      rowsCreated: 1000,
      errors: 0,
    });
    expect(fake.state.priceRows).toHaveLength(1000);
    expect(String(fake.state.pricing.lastPriceRefreshSummary)).toContain(
      "1 truncated matrix(es)"
    );
    expect(logger).toHaveBeenCalled();
    expect(String(logger.mock.calls[0][0])).toContain("truncated matrix");
  });

  it("counts a failing product as an error and continues with the rest", async () => {
    const fake = createFakePayload({
      products: [
        { id: 1, active: true, sinaLiteProductId: "2" },
        { id: 2, active: true, sinaLiteProductId: "7" },
      ],
      pricing: {},
    });
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/variants/2/")) return jsonResponse({}, 500);
      return jsonResponse([{ key: "5-9-31-79", price: 20.5 }]);
    }) as unknown as typeof fetch;
    const logger = vi.fn();

    const result = await refreshProductPrices({
      force: true,
      fetchFn,
      payload: fake.payload,
      logger,
    });

    expect(result).toMatchObject({
      skipped: false,
      completed: true,
      productsProcessed: 2,
      errors: 1,
      rowsUpserted: 1,
    });
    expect(logger).toHaveBeenCalledTimes(1);
  });
});
