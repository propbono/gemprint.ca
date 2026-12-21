// @vitest-environment node
import { describe, expect, it } from "vitest";
import { buildSeedPlan, loadSnapshot, missingSlugs } from "./product-seed.mjs";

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
