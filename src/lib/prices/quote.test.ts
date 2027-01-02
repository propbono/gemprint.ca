import { describe, expect, it, vi } from "vitest";
import { createPriceCache } from "../sinalite";

const payloadDataMocks = vi.hoisted(() => ({
  getProductPriceRows: vi.fn(),
}));

vi.mock("../payload-data", () => ({
  getProductPriceRows: payloadDataMocks.getProductPriceRows,
}));
import type { PriceRowsCache } from "./cache";
import {
  type PersistPriceRowInput,
  type QuotePriceRow,
  type ResolveCombinationInput,
  createRequestPriceRowLoader,
  resolveCombinationRetailPrice,
} from "./quote";

function makeDeps(
  overrides: {
    getPriceRows?: (productId: number) => Promise<QuotePriceRow[]>;
    persistPriceRow?: (
      input: PersistPriceRowInput
    ) => Promise<QuotePriceRow | null>;
    fetchSinaLitePrice?: (
      variantId: string,
      optionIds: number[]
    ) => Promise<number | null>;
    cache?: ReturnType<typeof createPriceCache>;
  } = {}
) {
  const getPriceRows =
    overrides.getPriceRows ?? vi.fn(async () => [] as QuotePriceRow[]);
  const persistPriceRow =
    overrides.persistPriceRow ??
    vi.fn(async (input: PersistPriceRowInput) => ({
      id: 1,
      basePrice: input.mode === "refresh" ? input.basePrice : input.basePrice,
      priceOverride: null,
      manuallyEdited: false,
    }));
  const fetchSinaLitePrice =
    overrides.fetchSinaLitePrice ?? vi.fn(async () => 10);
  const cache = overrides.cache ?? createPriceCache();
  return { getPriceRows, persistPriceRow, fetchSinaLitePrice, cache };
}

function input(
  overrides: Partial<ResolveCombinationInput> = {}
): ResolveCombinationInput {
  return {
    product: { id: 1, sinaLiteProductId: "2" },
    optionIds: [4, 9],
    markup: 1.6,
    ...overrides,
  };
}

describe("resolveCombinationRetailPrice — cached hit", () => {
  it("serves a stored row from the cache without calling SinaLite", async () => {
    const deps = makeDeps({
      getPriceRows: vi.fn(async () => [
        {
          id: 10,
          optionIds: [4, 9],
          basePrice: 12,
          priceOverride: null,
          fetchedAt: "2026-01-09T12:00:00.000Z",
        },
      ]),
    });

    const result = await resolveCombinationRetailPrice(
      input({ now: new Date("2026-01-10T00:00:00.000Z"), deps })
    );

    expect(result).toEqual({ price: 19, source: "cache", recorded: false });
    expect(deps.fetchSinaLitePrice).not.toHaveBeenCalled();
    expect(deps.persistPriceRow).not.toHaveBeenCalled();
  });

  it("matches the stored row regardless of option-id order", async () => {
    const deps = makeDeps({
      getPriceRows: vi.fn(async () => [
        { optionIds: [9, 4], basePrice: 12, priceOverride: null },
      ]),
    });

    const result = await resolveCombinationRetailPrice(input({ deps }));
    expect(result.price).toBe(19);
    expect(deps.fetchSinaLitePrice).not.toHaveBeenCalled();
  });
});

describe("resolveCombinationRetailPrice — per-row markup override", () => {
  it("applies the row's markupOverride ahead of the product/global markup", async () => {
    const deps = makeDeps({
      getPriceRows: vi.fn(async () => [
        {
          id: 10,
          optionIds: [4, 9],
          basePrice: 12,
          markupOverride: 2.5,
          priceOverride: null,
          fetchedAt: "2026-01-09T12:00:00.000Z",
        },
      ]),
    });
    const result = await resolveCombinationRetailPrice(
      input({ now: new Date("2026-01-10T00:00:00.000Z"), deps })
    );
    expect(result).toEqual({ price: 30, source: "cache", recorded: false });
  });

  it("uses the row's markupOverride when a stale row self-heals", async () => {
    const deps = makeDeps({
      getPriceRows: vi.fn(async () => [
        {
          id: 10,
          optionIds: [4, 9],
          basePrice: 12,
          markupOverride: 2.5,
          priceOverride: null,
          manuallyEdited: false,
          fetchedAt: "2026-01-01T00:00:00.000Z",
        },
      ]),
      fetchSinaLitePrice: vi.fn(async () => 20),
      persistPriceRow: vi.fn(async (p) => ({
        id: 10,
        basePrice: p.basePrice,
        markupOverride: 2.5,
        priceOverride: null,
        manuallyEdited: false,
      })),
    });
    const result = await resolveCombinationRetailPrice(
      input({
        priceRefreshDays: "1",
        now: new Date("2026-01-10T00:00:00.000Z"),
        deps,
      })
    );
    expect(result).toEqual({ price: 50, source: "cache", recorded: false });
  });
});

describe("resolveCombinationRetailPrice — operator override", () => {
  it("wins as-is and never calls SinaLite or persists", async () => {
    const deps = makeDeps({
      getPriceRows: vi.fn(async () => [
        {
          id: 10,
          optionIds: [4, 9],
          basePrice: 12,
          priceOverride: 25.5,
          manuallyEdited: true,
          fetchedAt: "2026-01-01T00:00:00.000Z",
        },
      ]),
    });

    const result = await resolveCombinationRetailPrice(
      input({ now: new Date("2026-01-10T00:00:00.000Z"), deps })
    );

    expect(result).toEqual({
      price: 25.5,
      source: "override",
      recorded: false,
    });
    expect(deps.fetchSinaLitePrice).not.toHaveBeenCalled();
    expect(deps.persistPriceRow).not.toHaveBeenCalled();
  });

  it("keeps a stale manual priceOverride even when markupOverride is also set", async () => {
    const deps = makeDeps({
      getPriceRows: vi.fn(async () => [
        {
          id: 10,
          optionIds: [4, 9],
          basePrice: 12,
          markupOverride: 2.5,
          priceOverride: 25.5,
          manuallyEdited: true,
          fetchedAt: "2026-01-01T00:00:00.000Z",
        },
      ]),
    });

    const result = await resolveCombinationRetailPrice(
      input({
        priceRefreshDays: "1",
        now: new Date("2026-01-10T00:00:00.000Z"),
        deps,
      })
    );

    expect(result).toEqual({
      price: 25.5,
      source: "override",
      recorded: false,
    });
    expect(deps.fetchSinaLitePrice).not.toHaveBeenCalled();
    expect(deps.persistPriceRow).not.toHaveBeenCalled();
  });
});

describe("resolveCombinationRetailPrice — stale row self-heal", () => {
  it("refreshes an old non-overridden row and uses the fresh price", async () => {
    const deps = makeDeps({
      getPriceRows: vi.fn(async () => [
        {
          id: 10,
          optionIds: [4, 9],
          basePrice: 12,
          priceOverride: null,
          manuallyEdited: false,
          fetchedAt: "2026-01-01T00:00:00.000Z",
        },
      ]),
      fetchSinaLitePrice: vi.fn(async () => 20),
      persistPriceRow: vi.fn(async (p) => ({
        id: 10,
        basePrice: p.mode === "refresh" ? 20 : p.basePrice,
        priceOverride: null,
        manuallyEdited: false,
      })),
    });

    const result = await resolveCombinationRetailPrice(
      input({
        now: new Date("2026-01-10T00:00:00.000Z"),
        priceRefreshDays: "1",
        deps,
      })
    );

    expect(result).toEqual({ price: 32, source: "cache", recorded: false });
    expect(deps.fetchSinaLitePrice).toHaveBeenCalledTimes(1);
    expect(deps.persistPriceRow).toHaveBeenCalledWith({
      mode: "refresh",
      rowId: 10,
      basePrice: 20,
      fetchedAt: "2026-01-10T00:00:00.000Z",
    });
  });

  it("falls back to the stored row when the live refresh fails", async () => {
    const deps = makeDeps({
      getPriceRows: vi.fn(async () => [
        {
          id: 10,
          optionIds: [4, 9],
          basePrice: 12,
          priceOverride: null,
          manuallyEdited: false,
          fetchedAt: "2026-01-01T00:00:00.000Z",
        },
      ]),
      fetchSinaLitePrice: vi.fn(async () => null),
    });

    const result = await resolveCombinationRetailPrice(
      input({
        now: new Date("2026-01-10T00:00:00.000Z"),
        priceRefreshDays: "1",
        deps,
      })
    );

    expect(result).toEqual({ price: 19, source: "cache", recorded: false });
    expect(deps.persistPriceRow).not.toHaveBeenCalled();
  });

  it("does not refresh a fresh non-overridden row", async () => {
    const deps = makeDeps({
      getPriceRows: vi.fn(async () => [
        {
          id: 10,
          optionIds: [4, 9],
          basePrice: 12,
          priceOverride: null,
          manuallyEdited: false,
          fetchedAt: "2026-01-09T08:00:00.000Z",
        },
      ]),
    });

    const result = await resolveCombinationRetailPrice(
      input({
        now: new Date("2026-01-10T00:00:00.000Z"),
        priceRefreshDays: "1",
        deps,
      })
    );

    expect(result.price).toBe(19);
    expect(deps.fetchSinaLitePrice).not.toHaveBeenCalled();
  });
});

describe("resolveCombinationRetailPrice — miss → live + insert", () => {
  it("quotes SinaLite once, inserts a sparse row, and returns the retail price", async () => {
    const deps = makeDeps({
      getPriceRows: vi.fn(async () => []),
      fetchSinaLitePrice: vi.fn(async () => 10),
      persistPriceRow: vi.fn(async (p) => ({
        id: 5,
        basePrice: p.mode === "insert" ? 10 : p.basePrice,
        priceOverride: null,
        manuallyEdited: false,
      })),
    });

    const result = await resolveCombinationRetailPrice(
      input({ now: new Date("2026-01-10T00:00:00.000Z"), deps })
    );

    expect(result).toEqual({ price: 16, source: "sina", recorded: true });
    expect(deps.persistPriceRow).toHaveBeenCalledWith({
      mode: "insert",
      productId: 1,
      key: "4-9",
      optionIds: [4, 9],
      basePrice: 10,
      fetchedAt: "2026-01-10T00:00:00.000Z",
      optionLabels: [],
      displayLabel: "4-9",
      productName: null,
    });
  });

  it("resolves a unique race by using the re-read operator override", async () => {
    const deps = makeDeps({
      getPriceRows: vi.fn(async () => []),
      fetchSinaLitePrice: vi.fn(async () => 10),
      persistPriceRow: vi.fn(async () => ({
        id: 5,
        basePrice: 30,
        priceOverride: 40,
        manuallyEdited: true,
      })),
    });

    const result = await resolveCombinationRetailPrice(input({ deps }));

    expect(result).toEqual({ price: 40, source: "override", recorded: true });
  });

  it("applies the re-read row's markupOverride on a unique race", async () => {
    const deps = makeDeps({
      getPriceRows: vi.fn(async () => []),
      fetchSinaLitePrice: vi.fn(async () => 10),
      persistPriceRow: vi.fn(async () => ({
        id: 5,
        basePrice: 10,
        markupOverride: 2.5,
        priceOverride: null,
        manuallyEdited: false,
      })),
    });

    const result = await resolveCombinationRetailPrice(input({ deps }));

    expect(result).toEqual({ price: 25, source: "sina", recorded: true });
  });

  it("returns null when SinaLite cannot price the combination", async () => {
    const deps = makeDeps({
      getPriceRows: vi.fn(async () => []),
      fetchSinaLitePrice: vi.fn(async () => null),
    });

    const result = await resolveCombinationRetailPrice(input({ deps }));

    expect(result).toEqual({ price: null, source: null, recorded: false });
    expect(deps.persistPriceRow).not.toHaveBeenCalled();
  });
});

describe("resolveCombinationRetailPrice — single-flight", () => {
  it("collapses concurrent identical quotes into one SinaLite call", async () => {
    let resolvePrice: ((price: number | null) => void) | undefined;
    const fetchSinaLitePrice = vi.fn(
      () =>
        new Promise<number | null>((resolve) => {
          resolvePrice = resolve;
        })
    );
    const deps = makeDeps({
      getPriceRows: vi.fn(async () => []),
      fetchSinaLitePrice,
      cache: createPriceCache(),
    });

    const args = input({ deps });
    const first = resolveCombinationRetailPrice(args);
    const second = resolveCombinationRetailPrice(args);

    await vi.waitFor(() => expect(fetchSinaLitePrice).toHaveBeenCalled());
    resolvePrice?.(10);

    const [a, b] = await Promise.all([first, second]);
    expect(fetchSinaLitePrice).toHaveBeenCalledTimes(1);
    expect(a.price).toBe(16);
    expect(b.price).toBe(16);
  });
});

describe("createRequestPriceRowLoader — request-scoped row reads", () => {
  it("reads a product's rows once per product across concurrent tiers", async () => {
    const find = vi.fn(async () => ({
      docs: [{ id: 1, optionIds: [4], basePrice: 10, priceOverride: null }],
    }));
    const payload = { find } as never;
    const loader = createRequestPriceRowLoader({ payload });

    const [first, second] = await Promise.all([loader(1), loader(1)]);
    expect(find).toHaveBeenCalledTimes(1);
    expect(first).toEqual(second);

    await loader(2);
    expect(find).toHaveBeenCalledTimes(2);
  });

  it("backs a whole batch quote with one row read per product", async () => {
    const find = vi.fn(async () => ({ docs: [] }));
    const loader = createRequestPriceRowLoader({ payload: { find } as never });
    const fetchSinaLitePrice = vi.fn(async () => 10);
    const persistPriceRow = vi.fn(async (p: PersistPriceRowInput) => ({
      id: 1,
      basePrice: p.basePrice,
      priceOverride: null,
      manuallyEdited: false,
    }));

    const tiers = await Promise.all(
      [4, 9].map((optionId) =>
        resolveCombinationRetailPrice({
          product: { id: 1, sinaLiteProductId: "2" },
          optionIds: [optionId],
          markup: 1.6,
          deps: {
            getPriceRows: loader,
            fetchSinaLitePrice,
            persistPriceRow,
            cache: createPriceCache(),
          },
        })
      )
    );

    expect(find).toHaveBeenCalledTimes(1);
    expect(tiers.map((tier) => tier.price)).toEqual([16, 16]);
  });
});

describe("shared Upstash read cache wiring", () => {
  const cachedRow = {
    id: 10,
    optionIds: [4, 9],
    basePrice: 12,
    priceOverride: null,
    manuallyEdited: false,
    fetchedAt: "2026-01-09T12:00:00.000Z",
  };

  function fakeCache(lookup: unknown): PriceRowsCache {
    return {
      lookup: vi.fn(async () => lookup) as PriceRowsCache["lookup"],
      store: vi.fn(async () => {}),
      bump: vi.fn(async () => {}),
    };
  }

  it("serves rows from the shared cache without touching the DB or Sina", async () => {
    payloadDataMocks.getProductPriceRows.mockReset();
    const sharedCache = fakeCache({ hit: true, rows: [cachedRow] });
    const fetchSinaLitePrice = vi.fn(async () => null);
    const result = await resolveCombinationRetailPrice(
      input({
        now: new Date("2026-01-10T00:00:00.000Z"),
        deps: {
          sharedCache,
          fetchSinaLitePrice,
          persistPriceRow: vi.fn(async () => null),
          cache: createPriceCache(),
        },
      })
    );

    expect(result).toEqual({ price: 19, source: "cache", recorded: false });
    expect(sharedCache.lookup).toHaveBeenCalledWith(1);
    expect(sharedCache.store).not.toHaveBeenCalled();
    expect(payloadDataMocks.getProductPriceRows).not.toHaveBeenCalled();
    expect(fetchSinaLitePrice).not.toHaveBeenCalled();
  });

  it("loads from the DB on a shared-cache miss and stores under the observed version", async () => {
    payloadDataMocks.getProductPriceRows.mockReset();
    payloadDataMocks.getProductPriceRows.mockResolvedValue([cachedRow]);
    const sharedCache = fakeCache({ hit: false, version: "3" });
    const result = await resolveCombinationRetailPrice(
      input({
        now: new Date("2026-01-10T00:00:00.000Z"),
        deps: {
          sharedCache,
          fetchSinaLitePrice: vi.fn(async () => null),
          persistPriceRow: vi.fn(async () => null),
          cache: createPriceCache(),
        },
      })
    );

    expect(result.price).toBe(19);
    expect(payloadDataMocks.getProductPriceRows).toHaveBeenCalledWith(1, true);
    expect(sharedCache.store).toHaveBeenCalledWith(1, "3", [cachedRow]);
  });

  it("bypasses the shared cache for authoritative reads (useSharedCache: false)", async () => {
    payloadDataMocks.getProductPriceRows.mockReset();
    payloadDataMocks.getProductPriceRows.mockResolvedValue([cachedRow]);
    const sharedCache = fakeCache({ hit: true, rows: [] });
    const result = await resolveCombinationRetailPrice(
      input({
        useSharedCache: false,
        now: new Date("2026-01-10T00:00:00.000Z"),
        deps: {
          sharedCache,
          fetchSinaLitePrice: vi.fn(async () => null),
          persistPriceRow: vi.fn(async () => null),
          cache: createPriceCache(),
        },
      })
    );

    expect(result.price).toBe(19);
    expect(sharedCache.lookup).not.toHaveBeenCalled();
    expect(sharedCache.store).not.toHaveBeenCalled();
    expect(payloadDataMocks.getProductPriceRows).toHaveBeenCalledWith(1, true);
  });

  it("does not store a failed database read in the shared cache", async () => {
    payloadDataMocks.getProductPriceRows.mockReset();
    payloadDataMocks.getProductPriceRows.mockRejectedValue(
      new Error("database unavailable")
    );
    const sharedCache = fakeCache({ hit: false, version: "3" });
    const result = await resolveCombinationRetailPrice(
      input({
        now: new Date("2026-01-10T00:00:00.000Z"),
        deps: {
          sharedCache,
          fetchSinaLitePrice: vi.fn(async () => 10),
          persistPriceRow: vi.fn(async () => null),
          cache: createPriceCache(),
        },
      })
    );

    expect(result.price).toBe(16);
    expect(sharedCache.store).not.toHaveBeenCalled();
  });

  it("falls back to the DB when the shared-cache lookup rejects", async () => {
    payloadDataMocks.getProductPriceRows.mockReset();
    payloadDataMocks.getProductPriceRows.mockResolvedValue([cachedRow]);
    const sharedCache: PriceRowsCache = {
      lookup: vi.fn(async () => {
        throw new Error("cache down");
      }) as PriceRowsCache["lookup"],
      store: vi.fn(async () => {}),
      bump: vi.fn(async () => {}),
    };
    const result = await resolveCombinationRetailPrice(
      input({
        now: new Date("2026-01-10T00:00:00.000Z"),
        deps: {
          sharedCache,
          fetchSinaLitePrice: vi.fn(async () => null),
          persistPriceRow: vi.fn(async () => null),
          cache: createPriceCache(),
        },
      })
    );

    expect(result.price).toBe(19);
    expect(payloadDataMocks.getProductPriceRows).toHaveBeenCalledWith(1, true);
    expect(sharedCache.store).not.toHaveBeenCalled();
  });
});

describe("resolveCombinationRetailPrice — human-readable option labels", () => {
  const productWithOptions = {
    id: 1,
    sinaLiteProductId: "2",
    optionGroups: [
      {
        group: "size",
        label: "Size",
        values: [{ optionId: 4, value: "3.5 x 2" }],
      },
      {
        group: "qty",
        label: "Quantity",
        values: [
          { optionId: 9, value: "250" },
          { optionId: 10, value: "500" },
        ],
      },
    ],
  };

  it("stores resolved optionLabels JSON and a display string on insert", async () => {
    const deps = makeDeps({
      getPriceRows: vi.fn(async () => []),
      fetchSinaLitePrice: vi.fn(async () => 10),
    });

    await resolveCombinationRetailPrice(
      input({
        product: productWithOptions,
        optionIds: [9, 4],
        now: new Date("2026-01-10T00:00:00.000Z"),
        deps,
      })
    );

    expect(deps.persistPriceRow).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: "insert",
        key: "4-9",
        optionIds: [4, 9],
        optionLabels: [
          { group: "size", label: "Size", optionId: 4, value: "3.5 x 2" },
          { group: "qty", label: "Quantity", optionId: 9, value: "250" },
        ],
        displayLabel: "Size: 3.5 x 2, Quantity: 250",
      })
    );
  });

  it("adds labels when self-healing a stale existing row", async () => {
    const deps = makeDeps({
      getPriceRows: vi.fn(async () => [
        {
          id: 10,
          optionIds: [4, 9],
          basePrice: 12,
          priceOverride: null,
          manuallyEdited: false,
          fetchedAt: "2026-01-01T00:00:00.000Z",
        },
      ]),
      fetchSinaLitePrice: vi.fn(async () => 20),
      persistPriceRow: vi.fn(async (p) => ({
        id: 10,
        basePrice: p.mode === "refresh" ? 20 : p.basePrice,
        priceOverride: null,
        manuallyEdited: false,
      })),
    });

    await resolveCombinationRetailPrice(
      input({
        product: productWithOptions,
        optionIds: [4, 9],
        priceRefreshDays: "1",
        now: new Date("2026-01-10T00:00:00.000Z"),
        deps,
      })
    );

    expect(deps.persistPriceRow).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: "refresh",
        rowId: 10,
        basePrice: 20,
        optionLabels: [
          { group: "size", label: "Size", optionId: 4, value: "3.5 x 2" },
          { group: "qty", label: "Quantity", optionId: 9, value: "250" },
        ],
        displayLabel: "Size: 3.5 x 2, Quantity: 250",
      })
    );
  });

  it("writes the labels into the Payload create payload by default", async () => {
    const create = vi.fn(
      async ({ data }: { data: Record<string, unknown> }) => ({
        id: 5,
        ...data,
      })
    );
    const payload = {
      find: vi.fn(async () => ({ docs: [] })),
      create,
    } as never;

    await resolveCombinationRetailPrice(
      input({
        product: productWithOptions,
        optionIds: [4, 9],
        now: new Date("2026-01-10T00:00:00.000Z"),
        deps: {
          payload,
          fetchSinaLitePrice: vi.fn(async () => 10),
          cache: createPriceCache(),
        },
      })
    );

    expect(create).toHaveBeenCalledWith({
      collection: "product-prices",
      data: expect.objectContaining({
        product: 1,
        key: "4-9",
        optionIds: [4, 9],
        basePrice: 10,
        fetchedAt: "2026-01-10T00:00:00.000Z",
        optionLabels: [
          { group: "size", label: "Size", optionId: 4, value: "3.5 x 2" },
          { group: "qty", label: "Quantity", optionId: 9, value: "250" },
        ],
        displayLabel: "Size: 3.5 x 2, Quantity: 250",
        productName: null,
      }),
      depth: 0,
      overrideAccess: true,
    });
  });

  it("serves existing rows that have no stored labels", async () => {
    const deps = makeDeps({
      getPriceRows: vi.fn(async () => [
        {
          id: 10,
          optionIds: [4, 9],
          basePrice: 12,
          priceOverride: null,
          fetchedAt: "2026-01-09T12:00:00.000Z",
        },
      ]),
    });
    const result = await resolveCombinationRetailPrice(
      input({
        product: productWithOptions,
        optionIds: [4, 9],
        now: new Date("2026-01-10T00:00:00.000Z"),
        deps,
      })
    );
    expect(result).toEqual({ price: 19, source: "cache", recorded: false });
  });
});
