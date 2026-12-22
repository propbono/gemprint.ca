// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import {
  buildSeedPlan,
  loadSnapshot,
  missingSlugs,
  runProductSeed,
  seedDesignFeeFor,
} from "./product-seed.mjs";

describe("missingSlugs", () => {
  it("returns only the slugs absent from the existing set", () => {
    expect(missingSlugs(["a", "b", "c"], ["b"])).toEqual(["a", "c"]);
  });

  it("returns nothing when every slug already exists", () => {
    expect(missingSlugs(["a", "b"], ["a", "b", "c"])).toEqual([]);
  });

  it("returns every slug for an empty existing set, dropping duplicates", () => {
    expect(missingSlugs(["a", "b", "a"], [])).toEqual(["a", "b"]);
  });

  it("handles missing inputs as empty", () => {
    expect(missingSlugs(undefined, undefined)).toEqual([]);
    expect(missingSlugs(["a"], undefined)).toEqual(["a"]);
  });
});

describe("buildSeedPlan", () => {
  const plan = buildSeedPlan(loadSnapshot());

  it("plans the launch categories and SKU products", () => {
    expect(plan.categories.map((category) => category.slug)).toEqual([
      "business-cards",
      "postcards",
      "flyers",
      "brochures",
      "real-estate-signs",
      "banners-signage",
      "ncr-forms",
    ]);
    expect(plan.products).toHaveLength(13);
    expect(new Set(plan.products.map((product) => product.slug)).size).toBe(13);
  });

  it("prices the launch categories with the standard design fee", () => {
    const fees = Object.fromEntries(
      plan.categories.map((category) => [category.slug, category.designFee])
    );
    expect(fees).toEqual({
      "business-cards": 25,
      postcards: 49,
      flyers: 40,
      brochures: 49,
      "real-estate-signs": 40,
      "banners-signage": 40,
      "ncr-forms": 49,
    });
  });

  it("defaults unknown category slugs to $49", () => {
    expect(seedDesignFeeFor("business-cards")).toBe(25);
    expect(seedDesignFeeFor("flyers")).toBe(40);
    expect(seedDesignFeeFor("signs")).toBe(49);
    expect(seedDesignFeeFor("something-else")).toBe(49);
  });

  it("treats an already-seeded catalogue as complete (nothing missing)", () => {
    const slugs = plan.products.map((product) => product.slug);
    expect(missingSlugs(slugs, slugs)).toEqual([]);
  });

  it("plans only the missing products when some rows already exist", () => {
    const slugs = plan.products.map((product) => product.slug);
    expect(missingSlugs(slugs, slugs.slice(0, 5))).toEqual(slugs.slice(5));
  });

  it("throws when the snapshot references an unknown SinaLite SKU", () => {
    expect(() =>
      buildSeedPlan({
        sinaLiteProducts: {},
        products: [
          { category: "flyers", variants: [{ sinaLiteProductId: 999999 }] },
        ],
      })
    ).toThrow(/missing SinaLite SKU 999999/);
  });
});

describe("runProductSeed (create-missing)", () => {
  it("skips entirely when the catalogue already has products", async () => {
    const create = vi.fn();
    const payload = {
      find: async () => ({ docs: [{ id: "p1", slug: "existing" }] }),
      create,
    };

    const stats = await runProductSeed(payload, { mode: "create-missing" });

    expect(stats.skipped).toBe(true);
    expect(stats.productsCreated).toBe(0);
    expect(stats.categoriesCreated).toBe(0);
    expect(create).not.toHaveBeenCalled();
  });

  it("creates products when the catalogue is empty", async () => {
    const create = vi.fn(async ({ collection, data }) => ({
      id: `${collection}-created`,
      ...data,
    }));
    const payload = {
      db: {
        beginTransaction: vi.fn(async () => "tx-1"),
        commitTransaction: vi.fn(async () => {}),
        rollbackTransaction: vi.fn(async () => {}),
      },
      find: async () => ({ docs: [] }),
      create,
    };

    const stats = await runProductSeed(payload, { mode: "create-missing" });

    expect(stats.skipped).toBe(false);
    expect(stats.productsCreated).toBe(13);
    expect(stats.categoriesCreated).toBe(7);
    expect(create).toHaveBeenCalledTimes(20);
    const categoryCreates = create.mock.calls
      .map(
        (call) =>
          call[0] as { collection: string; data: Record<string, unknown> }
      )
      .filter((call) => call.collection === "product-categories");
    expect(
      Object.fromEntries(
        categoryCreates.map((call) => [call.data.slug, call.data.designFee])
      )
    ).toMatchObject({ "business-cards": 25, flyers: 40, postcards: 49 });
    expect(payload.db.commitTransaction).toHaveBeenCalledWith("tx-1");
    expect(payload.db.rollbackTransaction).not.toHaveBeenCalled();
  });

  it("refreshes the design fee on existing categories in upsert mode only", async () => {
    const update = vi.fn(
      async ({ data }: { data: Record<string, unknown> }) => ({
        ...data,
      })
    );
    const payload = {
      find: async ({ collection }: { collection: string }) => ({
        docs:
          collection === "product-categories"
            ? [{ id: 1, slug: "business-cards" }]
            : [],
      }),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
        id: 1,
        ...data,
      })),
      update,
      db: {
        beginTransaction: vi.fn(async () => "tx-1"),
        commitTransaction: vi.fn(async () => {}),
        rollbackTransaction: vi.fn(async () => {}),
      },
    };

    const stats = await runProductSeed(payload, { mode: "upsert" });

    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: "product-categories",
        id: 1,
        data: { designFee: 25 },
      })
    );
    expect(stats.categoriesUpdated).toBe(1);
  });

  it("rolls back the transaction when a create fails partway", async () => {
    let creates = 0;
    const create = vi.fn(async ({ collection, data }) => {
      creates += 1;
      if (creates > 3) throw new Error("connection terminated");
      return { id: `${collection}-${creates}`, ...data };
    });
    const payload = {
      db: {
        beginTransaction: vi.fn(async () => "tx-1"),
        commitTransaction: vi.fn(async () => {}),
        rollbackTransaction: vi.fn(async () => {}),
      },
      find: async () => ({ docs: [] }),
      create,
    };

    await expect(
      runProductSeed(payload, { mode: "create-missing" })
    ).rejects.toThrow("connection terminated");

    expect(payload.db.commitTransaction).not.toHaveBeenCalled();
    expect(payload.db.rollbackTransaction).toHaveBeenCalledWith("tx-1");
  });
});
