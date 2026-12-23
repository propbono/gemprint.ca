import type { Payload } from "payload";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  evaluateRefreshCadence,
  parseOptionIds,
  refreshProductPrices,
  resolvePriceRefreshDays,
} from "./refresh";

type FakeProduct = {
  id: number;
  active?: boolean;
  sinaLiteProductId?: string | null;
  basePrice?: number | null;
};

type FakePriceRow = {
  id: number;
  product: number | { id: number; sinaLiteProductId?: string | null };
  key?: string | null;
  basePrice: number;
  priceOverride?: number | null;
  manuallyEdited?: boolean;
  optionIds?: unknown;
  fetchedAt?: string | null;
};

type FakeState = {
  pricing: Record<string, unknown>;
  priceRows: FakePriceRow[];
  products: FakeProduct[];
};

type FindArgs = {
  collection: string;
  where?: Record<string, unknown>;
  limit?: number;
};

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: test double replicates the subset of Payload's find used by the refresh phases.
function findHandler(state: FakeState, args: FindArgs) {
  const { collection, where, limit } = args;
  if (collection === "products") {
    return {
      docs: state.products
        .filter(
          (product) =>
            product.active === true &&
            typeof product.sinaLiteProductId === "string" &&
            product.sinaLiteProductId.trim() !== ""
        )
        .sort((a, b) => a.id - b.id),
    };
  }
  if (collection === "product-prices") {
    let docs = state.priceRows.slice();
    const and = ((where as { and?: unknown[] })?.and ?? []) as Record<
      string,
      unknown
    >[];
    for (const clause of and) {
      if (
        clause.id &&
        typeof clause.id === "object" &&
        "greater_than" in (clause.id as object)
      ) {
        const gt = (clause.id as { greater_than?: number }).greater_than;
        if (typeof gt === "number") {
          docs = docs.filter((row) => row.id > gt);
        }
      }
      if (
        clause.fetchedAt &&
        typeof clause.fetchedAt === "object" &&
        "less_than" in (clause.fetchedAt as object)
      ) {
        const lt = (clause.fetchedAt as { less_than?: string }).less_than;
        if (typeof lt === "string") {
          const threshold = new Date(lt).getTime();
          docs = docs.filter(
            (row) =>
              row.fetchedAt != null &&
              new Date(row.fetchedAt).getTime() < threshold
          );
        }
      }
      if (
        clause.priceOverride &&
        typeof clause.priceOverride === "object" &&
        "exists" in (clause.priceOverride as object)
      ) {
        docs = docs.filter((row) => row.priceOverride == null);
      }
      if (clause.or) {
        docs = docs.filter(
          (row) => row.manuallyEdited === false || row.manuallyEdited == null
        );
      }
    }
    docs = docs.sort((a, b) => a.id - b.id);
    const pageLimit = typeof limit === "number" ? limit : docs.length;
    return { docs: docs.slice(0, pageLimit) };
  }
  return { docs: [] };
}

function createFakePayload({
  products = [],
  pricing = {},
  priceRows = [],
}: {
  products?: FakeProduct[];
  pricing?: Record<string, unknown>;
  priceRows?: FakePriceRow[];
}) {
  const state: FakeState = {
    pricing: { ...pricing },
    priceRows: priceRows.map((row) => ({ ...row })),
    products: products.map((product) => ({ ...product })),
  };

  const findGlobal = vi.fn(async () => ({ ...state.pricing }));
  const updateGlobal = vi.fn(
    async ({ data }: { data: Record<string, unknown> }) => {
      Object.assign(state.pricing, data);
      return state.pricing;
    }
  );

  const find = vi.fn((args: FindArgs) => findHandler(state, args));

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
      if (collection === "product-prices") {
        const row = state.priceRows.find((candidate) => candidate.id === id);
        if (!row) throw new Error("row not found");
        Object.assign(row, data);
        return { ...row };
      }
      if (collection === "products") {
        const product = state.products.find((candidate) => candidate.id === id);
        if (!product) throw new Error("product not found");
        Object.assign(product, data);
        return { ...product };
      }
      return { id };
    }
  );

  const payload = {
    findGlobal,
    updateGlobal,
    find,
    update,
  } as unknown as Payload;

  return { payload, state, findGlobal, updateGlobal, find, update };
}

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

type MatrixRow = { key: string; price: number };

function makeFetch({
  matrix,
  enginePrice,
  pageSize = 1000,
  onVariants,
}: {
  matrix: Map<string, MatrixRow[]>;
  enginePrice?: (variantId: string, optionIds: number[]) => number | null;
  pageSize?: number;
  onVariants?: (url: string) => void;
}) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const variantsMatch = url.match(/\/variants\/([^/]+)\/(\d+)$/);
    if (variantsMatch) {
      onVariants?.(url);
      const rows = matrix.get(variantsMatch[1]) ?? [];
      const offset = Number(variantsMatch[2]);
      return jsonResponse(rows.slice(offset, offset + pageSize));
    }
    if (url.includes("/price/") && init?.method === "POST") {
      const variantId = url.split("/price/")[1].split("/")[0];
      const body = JSON.parse(String(init.body)) as {
        productOptions: number[];
      };
      const fallback = matrix
        .get(variantId)
        ?.find((row) => row.key === body.productOptions.join("-"))?.price;
      const price = enginePrice
        ? enginePrice(variantId, body.productOptions)
        : (fallback ?? null);
      return jsonResponse(price == null ? { error: "N/A" } : { price });
    }
    return jsonResponse({}, 404);
  }) as unknown as typeof fetch;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("resolvePriceRefreshDays", () => {
  it("accepts 1, 3 and 7 (numbers or strings) and defaults to 1", () => {
    expect(resolvePriceRefreshDays("1")).toBe(1);
    expect(resolvePriceRefreshDays("3")).toBe(3);
    expect(resolvePriceRefreshDays(7)).toBe(7);
    expect(resolvePriceRefreshDays(undefined)).toBe(1);
    expect(resolvePriceRefreshDays("30")).toBe(1);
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
    expect(
      evaluateRefreshCadence({ now, lastRefreshAt: null, refreshDays: "1" }).due
    ).toBe(true);
  });

  it("is not due within the cadence and due after it", () => {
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

  it("honours the 3-day and 7-day cadences", () => {
    expect(
      evaluateRefreshCadence({
        now,
        lastRefreshAt: "2026-01-08T07:00:00.000Z",
        refreshDays: "3",
      }).due
    ).toBe(false);
    expect(
      evaluateRefreshCadence({
        now,
        lastRefreshAt: "2026-01-02T07:00:00.000Z",
        refreshDays: "7",
      }).due
    ).toBe(true);
  });
});

describe("refreshProductPrices — cadence gate", () => {
  it("skips without calling SinaLite when not due and no cursor is set", async () => {
    const fake = createFakePayload({
      products: [{ id: 1, active: true, sinaLiteProductId: "2" }],
      pricing: {
        priceRefreshDays: "3",
        lastPriceRefreshAt: "2026-01-09T07:00:00.000Z",
      },
    });
    const fetchFn = makeFetch({ matrix: new Map() });

    const result = await refreshProductPrices({
      now: new Date("2026-01-10T07:00:00.000Z"),
      fetchFn,
      payload: fake.payload,
    });

    expect(result).toEqual({ skipped: true, reason: expect.any(String) });
    expect(fetchFn).not.toHaveBeenCalled();
    expect(fake.find).not.toHaveBeenCalled();
  });

  it("resumes when a phase cursor is set, regardless of the cadence gate", async () => {
    const fake = createFakePayload({
      products: [{ id: 1, active: true, sinaLiteProductId: "2" }],
      pricing: {
        priceRefreshDays: "7",
        lastPriceRefreshAt: "2026-01-09T07:00:00.000Z", // not due for 7d
        priceFromCursor: "1:0",
      },
    });
    const fetchFn = makeFetch({
      matrix: new Map([["2", [{ key: "1-1", price: 9.99 }]]]),
    });

    const result = await refreshProductPrices({
      now: new Date("2026-01-10T07:00:00.000Z"),
      fetchFn,
      payload: fake.payload,
    });

    expect(result).toMatchObject({ skipped: false, completed: true });
    expect(fake.state.products[0].basePrice).toBe(9.99);
  });
});

describe("refreshProductPrices — stale stored rows (phase 1)", () => {
  const matrix = new Map<string, MatrixRow[]>([
    ["2", [{ key: "4-9-30-79", price: 18.6 }]],
  ]);

  it("re-prices only stale non-overridden rows and leaves manual/fresh rows alone", async () => {
    const fake = createFakePayload({
      products: [{ id: 1, active: true, sinaLiteProductId: "2" }],
      pricing: { priceRefreshDays: "1", lastPriceRefreshAt: null },
      priceRows: [
        {
          id: 10,
          product: { id: 1, sinaLiteProductId: "2" },
          key: "4-9-30-79",
          optionIds: [4, 9, 30, 79],
          basePrice: 17,
          priceOverride: null,
          manuallyEdited: false,
          fetchedAt: "2026-01-01T00:00:00.000Z", // stale
        },
        {
          id: 11,
          product: { id: 1, sinaLiteProductId: "2" },
          key: "4-9-30-80",
          optionIds: [4, 9, 30, 80],
          basePrice: 20,
          priceOverride: 55,
          manuallyEdited: true,
          fetchedAt: "2026-01-01T00:00:00.000Z", // stale but manual
        },
        {
          id: 12,
          product: { id: 1, sinaLiteProductId: "2" },
          key: "4-9-30-81",
          optionIds: [4, 9, 30, 81],
          basePrice: 21,
          priceOverride: null,
          manuallyEdited: false,
          fetchedAt: "2026-01-09T08:00:00.000Z", // fresh
        },
      ],
    });
    const fetchFn = makeFetch({ matrix });

    const result = await refreshProductPrices({
      now: new Date("2026-01-10T07:00:00.000Z"),
      fetchFn,
      payload: fake.payload,
    });

    expect(result).toMatchObject({
      skipped: false,
      completed: true,
      rowsRefreshed: 1,
      refreshErrors: 0,
    });
    expect(fake.state.priceRows.find((row) => row.id === 10)).toMatchObject({
      basePrice: 18.6,
      priceOverride: null,
    });
    // Manual row is never touched; fresh row is left alone.
    expect(fake.state.priceRows.find((row) => row.id === 11)).toMatchObject({
      basePrice: 20,
      priceOverride: 55,
      manuallyEdited: true,
    });
    expect(fake.state.priceRows.find((row) => row.id === 12)).toMatchObject({
      basePrice: 21,
    });
  });

  it("counts a failed re-price as an error and continues", async () => {
    const fake = createFakePayload({
      products: [{ id: 1, active: true, sinaLiteProductId: "2" }],
      pricing: { priceRefreshDays: "1" },
      priceRows: [
        {
          id: 10,
          product: { id: 1, sinaLiteProductId: "2" },
          key: "4-9-30-79",
          optionIds: [4, 9, 30, 79],
          basePrice: 17,
          priceOverride: null,
          manuallyEdited: false,
          fetchedAt: "2026-01-01T00:00:00.000Z",
        },
      ],
    });
    const fetchFn = makeFetch({
      matrix: new Map(),
      enginePrice: () => null,
    });

    const result = await refreshProductPrices({
      now: new Date("2026-01-10T07:00:00.000Z"),
      fetchFn,
      payload: fake.payload,
    });

    expect(result).toMatchObject({
      skipped: false,
      completed: true,
      rowsRefreshed: 0,
      refreshErrors: 1,
    });
  });

  it("stops on the budget and persists the row cursor for the next run", async () => {
    let clock = 0;
    const clockSpy = vi.spyOn(Date, "now").mockImplementation(() => clock);

    const fake = createFakePayload({
      products: [{ id: 1, active: true, sinaLiteProductId: "2" }],
      pricing: { priceRefreshDays: "1" },
      priceRows: [
        {
          id: 10,
          product: { id: 1, sinaLiteProductId: "2" },
          key: "4-9-30-79",
          optionIds: [4, 9, 30, 79],
          basePrice: 17,
          priceOverride: null,
          manuallyEdited: false,
          fetchedAt: "2026-01-01T00:00:00.000Z",
        },
        {
          id: 11,
          product: { id: 1, sinaLiteProductId: "2" },
          key: "4-9-30-80",
          optionIds: [4, 9, 30, 80],
          basePrice: 20,
          priceOverride: null,
          manuallyEdited: false,
          fetchedAt: "2026-01-01T00:00:00.000Z",
        },
      ],
    });
    // Advance the clock past the budget on the first product-prices update.
    const originalUpdate = fake.update.getMockImplementation();
    fake.update.mockImplementation(async (args) => {
      const result = await (originalUpdate ?? (async (a) => a))(args);
      clock += 100;
      return result;
    });
    const fetchFn = makeFetch({
      matrix: new Map([
        [
          "2",
          [
            { key: "4-9-30-79", price: 18.6 },
            { key: "4-9-30-80", price: 19.6 },
          ],
        ],
      ]),
    });

    const first = await refreshProductPrices({
      now: new Date("2026-01-10T07:00:00.000Z"),
      timeBudgetMs: 100,
      fetchFn,
      payload: fake.payload,
    });

    expect(first).toMatchObject({
      skipped: false,
      completed: false,
      rowsRefreshed: 1,
      cursor: "10",
    });
    expect(fake.state.pricing.priceRefreshCursor).toBe("10");
    expect(fake.state.pricing.lastPriceRefreshAt).toBeUndefined();

    // Second run resumes after cursor 10 (cadence is not relevant while a
    // cursor is set) and refreshes the remaining row.
    clock = 0;
    const second = await refreshProductPrices({
      now: new Date("2026-01-10T07:00:00.000Z"),
      timeBudgetMs: 60_000,
      fetchFn,
      payload: fake.payload,
    });

    expect(second).toMatchObject({ completed: true, rowsRefreshed: 1 });
    expect(fake.state.priceRows.find((row) => row.id === 11)).toMatchObject({
      basePrice: 19.6,
    });

    clockSpy.mockRestore();
  });
});

describe("refreshProductPrices — from-price min scan (phase 2)", () => {
  it("pages the matrix and writes the cheapest wholesale price to basePrice", async () => {
    const rows = Array.from({ length: 2500 }, (_, index) => ({
      key: `1-${index}`,
      price: index === 1500 ? 5.25 : 10 + (index % 7),
    }));
    const fake = createFakePayload({
      products: [
        { id: 1, active: true, sinaLiteProductId: "2", basePrice: 99 },
      ],
      pricing: { priceRefreshDays: "1" },
    });
    const fetchFn = makeFetch({ matrix: new Map([["2", rows]]) });

    const result = await refreshProductPrices({
      now: new Date("2026-01-10T07:00:00.000Z"),
      fetchFn,
      payload: fake.payload,
    });

    expect(result).toMatchObject({
      skipped: false,
      completed: true,
      productsScanned: 1,
      scanErrors: 0,
    });
    expect(fake.state.products[0].basePrice).toBe(5.25);
    expect(fake.state.pricing.priceFromCursor).toBeNull();
  });

  it("resumes a mid-scan product from its offset", async () => {
    const rows = Array.from({ length: 2500 }, (_, index) => ({
      key: `1-${index}`,
      price: index === 2200 ? 3.5 : 10 + (index % 5),
    }));
    const fake = createFakePayload({
      products: [
        { id: 1, active: true, sinaLiteProductId: "2", basePrice: 99 },
      ],
      pricing: {
        priceRefreshDays: "7",
        lastPriceRefreshAt: "2026-01-09T07:00:00.000Z", // not due
        priceFromCursor: "1:1000", // resume past page 0
      },
    });
    const offsets: number[] = [];
    const fetchFn = makeFetch({
      matrix: new Map([["2", rows]]),
      onVariants: (url) => offsets.push(Number(url.split("/").pop())),
    });

    const result = await refreshProductPrices({
      now: new Date("2026-01-10T07:00:00.000Z"),
      fetchFn,
      payload: fake.payload,
    });

    expect(result).toMatchObject({ skipped: false, completed: true });
    expect(fake.state.products[0].basePrice).toBe(3.5);
    // Only offset 1000 and 2000 are fetched — offset 0 is skipped on resume.
    expect(offsets).toEqual([1000, 2000]);
  });

  it("carries the partial minimum across a mid-scan resume", async () => {
    const rows = Array.from({ length: 2500 }, (_, index) => ({
      key: `1-${index}`,
      price: index === 500 ? 2.5 : 10 + (index % 7),
    }));
    const fake = createFakePayload({
      products: [
        { id: 1, active: true, sinaLiteProductId: "2", basePrice: 99 },
      ],
      pricing: {
        priceRefreshDays: "7",
        lastPriceRefreshAt: "2026-01-09T07:00:00.000Z", // not due
        priceFromCursor: "1:1000:2.5", // carried min from page 0
      },
    });
    const fetchFn = makeFetch({ matrix: new Map([["2", rows]]) });

    const result = await refreshProductPrices({
      now: new Date("2026-01-10T07:00:00.000Z"),
      fetchFn,
      payload: fake.payload,
    });

    expect(result).toMatchObject({ skipped: false, completed: true });
    expect(fake.state.products[0].basePrice).toBe(2.5);
  });

  it("counts a per-product fetch error and continues to the next product", async () => {
    const fake = createFakePayload({
      products: [
        { id: 1, active: true, sinaLiteProductId: "2", basePrice: 99 },
        { id: 2, active: true, sinaLiteProductId: "7", basePrice: 50 },
      ],
      pricing: { priceRefreshDays: "1" },
    });
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/variants/2/")) return jsonResponse({}, 500);
      return jsonResponse([{ key: "5-9-31-79", price: 20.5 }]);
    }) as unknown as typeof fetch;

    const result = await refreshProductPrices({
      now: new Date("2026-01-10T07:00:00.000Z"),
      fetchFn,
      payload: fake.payload,
    });

    expect(result).toMatchObject({
      skipped: false,
      completed: true,
      productsScanned: 1,
      scanErrors: 1,
    });
    expect(fake.state.products[1].basePrice).toBe(20.5);
  });
});
