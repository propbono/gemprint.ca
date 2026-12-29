// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import {
  buildSeedPlan,
  loadSnapshot,
  missingSlugs,
  normalizeOptionValue,
  normalizePrintedSides,
  paperFinishFor,
  runProductSeed,
  seedDesignFeeFor,
  seedMarkupFor,
  sortOptionGroups,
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
      "door-hangers",
    ]);
    expect(plan.products).toHaveLength(20);
    expect(new Set(plan.products.map((product) => product.slug)).size).toBe(20);
    const businessCardSlugs = plan.products
      .filter((product) => product.categorySlug === "business-cards")
      .map((product) => product.slug);
    expect(businessCardSlugs).toEqual([
      "business-cards-14pt-aq",
      "business-cards-14pt-uv-high-gloss",
      "business-cards-16pt-aq",
      "business-cards-16pt-uv",
      "business-cards-18pt-matte-silk-lamination",
      "business-cards-18pt-gloss-lamination",
    ]);
    const doorHangerSlugs = plan.products
      .filter((product) => product.categorySlug === "door-hangers")
      .map((product) => product.slug);
    expect(doorHangerSlugs).toEqual([
      "door-hangers-14pt-aq",
      "door-hangers-14pt-uv-high-gloss",
      "door-hangers-14pt-matte-finish",
      "door-hangers-13pt-enviro-uncoated",
    ]);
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
      "door-hangers": 49,
    });
  });

  it("seeds per-category markup and leaves unlisted categories null", () => {
    expect(seedMarkupFor("door-hangers")).toBe(1.9);
    expect(seedMarkupFor("business-cards")).toBe(2.5);
    expect(seedMarkupFor("ncr-forms")).toBeNull();
    const seeded: Record<string, number> = {
      "business-cards": 2.5,
      "door-hangers": 1.9,
    };
    for (const product of plan.products) {
      const expected = seeded[product.categorySlug] ?? null;
      const is18ptOverride = product.slug.includes("-18pt-");
      expect(product.seedMarkup).toBe(is18ptOverride ? 2 : expected);
    }
  });

  it("seeds markup 2 for the 18pt business cards and 2.5 for the other business cards", () => {
    const businessCards = plan.products.filter(
      (product) => product.categorySlug === "business-cards"
    );
    expect(businessCards).toHaveLength(6);
    expect(
      businessCards.map((product) => product.data.sinaLiteProductId).sort()
    ).toEqual(["10", "15", "16", "2", "7", "9"]);
    for (const product of businessCards) {
      const is18pt = product.slug.includes("-18pt-");
      expect(product.seedMarkup).toBe(is18pt ? 2 : 2.5);
    }
    for (const slug of [
      "business-cards-18pt-gloss-lamination",
      "business-cards-18pt-matte-silk-lamination",
    ]) {
      expect(
        businessCards.find((product) => product.slug === slug)?.seedMarkup
      ).toBe(2);
      expect(seedMarkupFor("business-cards", slug)).toBe(2);
    }
    for (const slug of [
      "business-cards-14pt-aq",
      "business-cards-14pt-uv-high-gloss",
      "business-cards-16pt-aq",
      "business-cards-16pt-uv",
    ]) {
      expect(
        businessCards.find((product) => product.slug === slug)?.seedMarkup
      ).toBe(2.5);
    }
  });

  it("leaves the markup unset for unlisted categories", () => {
    const others = plan.products.filter(
      (product) =>
        product.categorySlug !== "business-cards" &&
        product.categorySlug !== "door-hangers"
    );
    expect(others.length).toBeGreaterThan(0);
    for (const product of others) {
      expect(product.seedMarkup).toBeNull();
      expect("markup" in product.data).toBe(false);
    }
    expect(seedMarkupFor("flyers")).toBeNull();
    expect(seedMarkupFor("postcards")).toBeNull();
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

describe("option group ordering & labels", () => {
  const plan = buildSeedPlan(loadSnapshot());
  const bySlug = new Map(
    plan.products.map((product) => [product.slug, product])
  );

  function groupLabels(slug: string) {
    const product = bySlug.get(slug);
    if (!product) throw new Error(`Unknown slug: ${slug}`);
    return product.data.optionGroups.map((group) => group.label);
  }

  it("orders business cards per the captain's list", () => {
    expect(groupLabels("business-cards-14pt-aq")).toEqual([
      "Size",
      "Printed Sides",
      "Coating",
      "Round Corners",
      "Turnaround",
      "Quantity",
    ]);
    expect(groupLabels("business-cards-16pt-aq")).toEqual([
      "Size",
      "Printed Sides",
      "Coating",
      "Round Corners",
      "Turnaround",
      "Quantity",
    ]);
    expect(groupLabels("business-cards-16pt-uv")).toEqual([
      "Size",
      "Printed Sides",
      "Coating",
      "Round Corners",
      "Turnaround",
      "Quantity",
    ]);
  });

  it("orders flyers per the captain's list and adds the 80lb product", () => {
    expect(groupLabels("flyers-100lb-gloss-text")).toEqual([
      "Size",
      "Printed Sides",
      "Coating",
      "Bundling",
      "Turnaround",
      "Quantity",
    ]);
    const flyers = plan.products.filter(
      (product) => product.categorySlug === "flyers"
    );
    expect(flyers).toHaveLength(3);
    expect(flyers.map((product) => product.data.paperFinish)).toContain(
      "80lb Enviro Uncoated"
    );
  });

  it("keeps unnamed SinaLite groups after the named ones and before Turnaround", () => {
    // Brochures: Bundling + folding-sample are not in the captain's list.
    expect(groupLabels("brochures-100lb-gloss-text")).toEqual([
      "Size",
      "Printed Sides",
      "Coating",
      "Fold Type",
      "Bundling",
      "Folding Sample",
      "Turnaround",
      "Quantity",
    ]);
    // Coroplast: H-Stand Compatible + Need H Stand after Grommets.
    expect(groupLabels("4mm-coroplast-yard-signs")).toEqual([
      "Size",
      "Printed Sides",
      "Grommets",
      "H-Stand Compatible",
      "Need H Stand",
      "Turnaround",
      "Quantity",
    ]);
    // Pull-up banner: Includes Metal Stand between Printed Sides and Turnaround.
    expect(groupLabels("pull-up-banners-13oz-matte-vinyl-silverbase")).toEqual([
      "Size",
      "Printed Sides",
      "Includes Metal Stand",
      "Turnaround",
      "Quantity",
    ]);
  });

  it("labels the SinaLite Stock group Printed Sides and numbers NCR correctly", () => {
    expect(groupLabels("ncr-forms-20lb-uncoated")).toEqual([
      "Size",
      "Printed Sides",
      "Coating",
      "Parts",
      "Variable Numbering",
      "Turnaround",
      "Quantity",
    ]);
  });

  it("orders door hangers size → sides → coating → bindery → bundling", () => {
    expect(groupLabels("door-hangers-14pt-aq")).toEqual([
      "Size",
      "Printed Sides",
      "Coating",
      "Bindery",
      "Bundling",
      "Turnaround",
      "Quantity",
    ]);
    expect(groupLabels("door-hangers-13pt-enviro-uncoated")).toEqual([
      "Size",
      "Printed Sides",
      "Coating",
      "Bindery",
      "Bundling",
      "Turnaround",
      "Quantity",
    ]);
  });
});

describe("normalizePrintedSides", () => {
  it("maps one-sided and two-sided stocks to the captain's wording", () => {
    expect(normalizePrintedSides("14PT Printed 1 Side (4/0)")).toBe(
      "Front only"
    );
    expect(normalizePrintedSides("14PT Printed 2 Sides (4/4)")).toBe(
      "Front and Back"
    );
    expect(normalizePrintedSides("16PT Printed 1 Side (4/0)")).toBe(
      "Front only"
    );
    expect(normalizePrintedSides("16PT Printed 2 Sides (4/4)")).toBe(
      "Front and Back"
    );
    expect(normalizePrintedSides("4mm Coroplast Printed 1 Sided (4/0)")).toBe(
      "Front only"
    );
    expect(
      normalizePrintedSides("4mm Coroplast Printed 2 Sided (4/4) - Same Image")
    ).toBe("Front and Back (same image)");
    expect(normalizePrintedSides("80LB Enviro Printed 2 Sides (4/4)")).toBe(
      "Front and Back"
    );
  });

  it("keeps option ids unchanged and trims YES/NO values", () => {
    expect(normalizeOptionValue("Round Corners", "YES")).toBe("Yes");
    expect(normalizeOptionValue("Round Corners", "NO")).toBe("No");
    expect(normalizeOptionValue("Stock", "14PT Printed 1 Side (4/0)")).toBe(
      "Front only"
    );
    expect(normalizeOptionValue("Stock", "16PT Printed 2 Sides (4/4)")).toBe(
      "Front and Back"
    );
    expect(normalizeOptionValue("Coating", "Gloss AQ")).toBe("Gloss AQ");
  });
});

describe("sortOptionGroups", () => {
  it("sorts named groups and slots unnamed groups before Turnaround", () => {
    const groups = [
      { group: "qty", options: [] },
      { group: "Turnaround", options: [] },
      { group: "size", options: [] },
      { group: "Bundling", options: [] },
      { group: "Stock", options: [] },
      { group: "Coating", options: [] },
      { group: "Fold Type", options: [] },
      { group: "Do you have a folding sample?", options: [] },
    ];
    expect(
      sortOptionGroups(groups, "brochures").map((group) => group.group)
    ).toEqual([
      "size",
      "Stock",
      "Coating",
      "Fold Type",
      "Bundling",
      "Do you have a folding sample?",
      "Turnaround",
      "qty",
    ]);
  });

  it("treats Rounded Corners as Round Corners for business cards", () => {
    expect(
      sortOptionGroups(
        [
          { group: "size", options: [] },
          { group: "Rounded Corners", options: [] },
          { group: "Stock", options: [] },
        ],
        "business-cards"
      ).map((group) => group.group)
    ).toEqual(["size", "Stock", "Rounded Corners"]);
  });
});

describe("paperFinishFor", () => {
  it("uses the variant name and falls back to name-minus-category", () => {
    expect(
      paperFinishFor(
        { name: "14pt + AQ" },
        { name: "Business Cards 14pt + AQ" },
        { category: "business-cards" }
      )
    ).toBe("14pt + AQ");
    expect(
      paperFinishFor(
        { name: "16pt + AQ" },
        { name: "Business cards 16pt + AQ" },
        { category: "business-cards" }
      )
    ).toBe("16pt + AQ");
    expect(
      paperFinishFor(
        {},
        { name: "Business Cards 14pt + AQ" },
        { category: "business-cards" }
      )
    ).toBe("14pt + AQ");
    expect(
      paperFinishFor(
        {},
        { name: "Business cards 16pt + AQ" },
        { category: "business-cards" }
      )
    ).toBe("16pt + AQ");
    expect(
      paperFinishFor({}, { name: "Some Product" }, { category: "flyers" })
    ).toBeNull();
  });
});

describe("16pt business cards (live SinaLite snapshot)", () => {
  const plan = buildSeedPlan(loadSnapshot());
  const bySlug = new Map(
    plan.products.map((product) => [product.slug, product])
  );

  const aq = bySlug.get("business-cards-16pt-aq");
  const uv = bySlug.get("business-cards-16pt-uv");

  it("seeds markup 2.5 on the 16pt products (SKUs 15 and 16)", () => {
    expect(aq?.seedMarkup).toBe(2.5);
    expect(uv?.seedMarkup).toBe(2.5);
  });

  it("seeds markup 2 on the 18pt products (SKUs 9 and 10)", () => {
    expect(
      bySlug.get("business-cards-18pt-matte-silk-lamination")?.seedMarkup
    ).toBe(2);
    expect(bySlug.get("business-cards-18pt-gloss-lamination")?.seedMarkup).toBe(
      2
    );
  });

  function optionGroup(product: typeof aq, group: string) {
    return product?.data.optionGroups.find((entry) => entry.group === group);
  }

  it("plans both 16pt products from SKUs 15 and 16 with the live base prices", () => {
    expect(aq?.data).toMatchObject({
      name: "Business cards 16pt + AQ",
      sinaLiteProductId: "15",
      paperFinish: "16pt + AQ",
      minQuantity: 250,
      maxQuantity: 25000,
      basePrice: 13.03,
      image: "/images/products/business-cards-16pt-aq.webp",
      active: true,
    });
    expect(uv?.data).toMatchObject({
      name: "Business cards 16pt + UV",
      sinaLiteProductId: "16",
      paperFinish: "16pt + UV",
      minQuantity: 25,
      maxQuantity: 25000,
      basePrice: 9.25,
      image: "/images/products/business-cards-16pt-uv.webp",
      active: true,
    });
  });

  it("carries the 16pt Stock, Coating and quantity option values", () => {
    for (const product of [aq, uv]) {
      expect(optionGroup(product, "Stock")?.values).toEqual([
        { optionId: 550, value: "Front only" },
        { optionId: 551, value: "Front and Back" },
      ]);
    }
    expect(optionGroup(aq, "qty")?.values).toEqual([
      { optionId: 9, value: "250" },
      { optionId: 12, value: "500" },
      { optionId: 13, value: "750" },
      { optionId: 14, value: "1000" },
      { optionId: 22, value: "2500" },
      { optionId: 23, value: "5000" },
      { optionId: 25, value: "10000" },
      { optionId: 60, value: "15000" },
      { optionId: 61, value: "20000" },
      { optionId: 62, value: "25000" },
    ]);
    expect(optionGroup(uv, "qty")?.values).toEqual([
      { optionId: 5, value: "50" },
      { optionId: 6, value: "75" },
      { optionId: 7, value: "100" },
      { optionId: 9, value: "250" },
      { optionId: 12, value: "500" },
      { optionId: 13, value: "750" },
      { optionId: 14, value: "1000" },
      { optionId: 22, value: "2500" },
      { optionId: 23, value: "5000" },
      { optionId: 25, value: "10000" },
      { optionId: 60, value: "15000" },
      { optionId: 61, value: "20000" },
      { optionId: 62, value: "25000" },
      { optionId: 105, value: "25" },
    ]);
    expect(optionGroup(aq, "Coating")?.values).toEqual([
      { optionId: 133, value: "Gloss AQ" },
    ]);
    expect(optionGroup(uv, "Coating")?.values).toEqual(
      expect.arrayContaining([
        { optionId: 107, value: "UV" },
        { optionId: 145, value: "UV PG 1 Only" },
      ])
    );
  });

  it("keeps the 14pt products planned alongside the 16pt ones", () => {
    expect(bySlug.get("business-cards-14pt-aq")?.data).toMatchObject({
      name: "Business Cards 14pt + AQ",
      sinaLiteProductId: "2",
      paperFinish: "14pt + AQ",
      active: true,
    });
    expect(bySlug.get("business-cards-14pt-uv-high-gloss")?.data).toMatchObject(
      {
        name: "Business Cards 14pt + UV (High Gloss)",
        sinaLiteProductId: "7",
        paperFinish: "14pt + UV (High Gloss)",
        active: true,
      }
    );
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
    expect(stats.productsCreated).toBe(20);
    expect(stats.categoriesCreated).toBe(8);
    expect(create).toHaveBeenCalledTimes(28);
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

    // The seeded markup is applied on the create path: business cards get 2.5
    // (18pt: 2), door hangers get 1.9, every other category keeps the global
    // default (no `markup` key).
    const productCreates = create.mock.calls
      .map(
        (call) =>
          call[0] as { collection: string; data: Record<string, unknown> }
      )
      .filter((call) => call.collection === "products");
    const doorHangerIds = new Set(["69", "70", "71", "72"]);
    const doorHangerCreates = productCreates.filter((call) =>
      doorHangerIds.has(String(call.data.sinaLiteProductId))
    );
    expect(doorHangerCreates).toHaveLength(4);
    for (const call of doorHangerCreates) {
      expect(call.data.markup).toBe(1.9);
    }
    const businessCardCreates = productCreates.filter((call) =>
      String(call.data.slug).startsWith("business-cards-")
    );
    expect(businessCardCreates).toHaveLength(6);
    for (const call of businessCardCreates) {
      const is18pt = String(call.data.slug).includes("-18pt-");
      expect(call.data.markup).toBe(is18pt ? 2 : 2.5);
    }
    for (const call of productCreates.filter(
      (entry) =>
        !(
          businessCardCreates.includes(entry) ||
          doorHangerCreates.includes(entry)
        )
    )) {
      expect("markup" in call.data).toBe(false);
    }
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

  it("applies seeded markup on upsert only when the product has none", async () => {
    const run = async (
      existingMarkup: number | null,
      { category, slug }: { category: string; slug: string } = {
        category: "door-hangers",
        slug: "door-hangers-14pt-aq",
      }
    ) => {
      const update = vi.fn(
        async ({ data }: { data: Record<string, unknown> }) => ({
          ...data,
        })
      );
      const payload = {
        find: async ({ collection }: { collection: string }) => ({
          docs:
            collection === "product-categories"
              ? [{ id: 11, slug: category }]
              : [
                  {
                    id: 21,
                    slug,
                    markup: existingMarkup,
                  },
                ],
        }),
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
          id: 99,
          ...data,
        })),
        update,
        db: {
          beginTransaction: vi.fn(async () => "tx-1"),
          commitTransaction: vi.fn(async () => {}),
          rollbackTransaction: vi.fn(async () => {}),
        },
      };
      await runProductSeed(payload, { mode: "upsert" });
      return update.mock.calls
        .map(
          (call) =>
            call[0] as { collection: string; data: Record<string, unknown> }
        )
        .filter((call) => call.collection === "products")[0];
    };

    // No explicit markup yet → the seed fills in 1.9.
    expect(await run(null)).toMatchObject({ data: { markup: 1.9 } });

    // An operator already set a markup → the seed leaves it untouched.
    const withOperatorMarkup = await run(2);
    expect(withOperatorMarkup.data.markup).toBeUndefined();

    // Business cards: 2.5 for 14pt/16pt, 2 for the 18pt override.
    expect(
      await run(null, {
        category: "business-cards",
        slug: "business-cards-14pt-aq",
      })
    ).toMatchObject({ data: { markup: 2.5 } });
    expect(
      await run(null, {
        category: "business-cards",
        slug: "business-cards-18pt-gloss-lamination",
      })
    ).toMatchObject({ data: { markup: 2 } });
    const with18ptOperatorMarkup = await run(3, {
      category: "business-cards",
      slug: "business-cards-18pt-gloss-lamination",
    });
    expect(with18ptOperatorMarkup.data.markup).toBeUndefined();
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
