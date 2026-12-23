import { describe, expect, it } from "vitest";
import {
  type CatalogueSnapshot,
  applySingletonSelections,
  catalogItemFields,
  categoryFromSnapshot,
  completeSelection,
  defaultQuantityForProduct,
  designFeeForCategory,
  isDesignServiceSelected,
  optionIdsFromStoredOptions,
  optionLabelsForIds,
  optionSelectionFromOptionIds,
  orderedOptionGroups,
  priceOrderItemCombination,
  priceSnapshotItem,
  productFromSnapshot,
  productsForCategory,
  quantityChoices,
  selectedOptionIdsFromSelection,
} from "./order-items";

const SNAPSHOT: CatalogueSnapshot = {
  categories: [
    { id: 1, name: "Business Cards", slug: "business-cards", designFee: 25 },
    { id: 2, name: "Flyers", slug: "flyers", designFee: 40 },
  ],
  products: [
    {
      id: 10,
      name: "Gloss Business Cards",
      slug: "gloss-business-cards",
      categoryId: 1,
      optionGroups: [
        {
          group: "size",
          label: "Size",
          values: [
            { optionId: 100, value: "3.5 x 2" },
            { optionId: 101, value: "2 x 2" },
          ],
        },
        {
          group: "sides",
          label: "Sides",
          values: [{ optionId: 200, value: "1 Side" }],
        },
        {
          group: "qty",
          label: "Quantity",
          values: [
            { optionId: 300, value: "100" },
            { optionId: 301, value: "250" },
            { optionId: 302, value: "500" },
          ],
        },
      ],
      markup: null,
      minQuantity: 100,
      maxQuantity: 500,
      basePrice: 50,
    },
    {
      id: 11,
      name: "Matte Business Cards",
      slug: "matte-business-cards",
      categoryId: 1,
      optionGroups: [
        {
          group: "qty",
          label: "Quantity",
          values: [{ optionId: 400, value: "50" }],
        },
      ],
      markup: 2,
      minQuantity: 50,
      maxQuantity: 50,
      basePrice: 10,
    },
    {
      id: 20,
      name: "Flyers",
      slug: "flyers",
      categoryId: 2,
      optionGroups: [
        {
          group: "qty",
          label: "Quantity",
          values: [{ optionId: 500, value: "100" }],
        },
      ],
      markup: null,
      minQuantity: 100,
      maxQuantity: 100,
      basePrice: 30,
    },
  ],
  prices: {
    "10": [
      { optionIds: [100, 200, 300], basePrice: 50, priceOverride: null },
      { optionIds: [100, 200, 301], basePrice: 80, priceOverride: 150 },
      { optionIds: [101, 200, 300], basePrice: 40, priceOverride: null },
    ],
    "11": [{ optionIds: [400], basePrice: 10, priceOverride: null }],
    "20": [{ optionIds: [500], basePrice: 30, priceOverride: null }],
  },
  defaultMarkup: 1.6,
  printFiles: [
    { id: 101, displayName: "logo.pdf" },
    { id: 102, displayName: "back.pdf" },
  ],
};

const PRODUCT = SNAPSHOT.products[0];

describe("snapshot cascade helpers", () => {
  it("filters active products by category", () => {
    expect(productsForCategory(SNAPSHOT, 1).map((p) => p.id)).toEqual([10, 11]);
    expect(productsForCategory(SNAPSHOT, 2).map((p) => p.id)).toEqual([20]);
    expect(productsForCategory(SNAPSHOT, 999)).toEqual([]);
    expect(productsForCategory(SNAPSHOT, "")).toEqual([]);
  });

  it("looks up products and categories by id", () => {
    expect(productFromSnapshot(SNAPSHOT, 10)?.name).toBe(
      "Gloss Business Cards"
    );
    expect(productFromSnapshot(SNAPSHOT, "999")).toBeNull();
    expect(categoryFromSnapshot(SNAPSHOT, 2)?.slug).toBe("flyers");
    expect(categoryFromSnapshot(SNAPSHOT, null)).toBeNull();
  });

  it("orders option groups per configurator step order and hides qty", () => {
    const groups = orderedOptionGroups(PRODUCT.optionGroups);
    expect(groups.map((group) => group.group)).toEqual(["size", "sides"]);
  });

  it("offers quantity break steps filtered by min/max", () => {
    expect(quantityChoices(PRODUCT)).toEqual([100, 250, 500]);
    expect(quantityChoices({ ...PRODUCT, maxQuantity: 250 })).toEqual([
      100, 250,
    ]);
    expect(defaultQuantityForProduct({ ...PRODUCT, minQuantity: 250 })).toBe(
      250
    );
  });
});

describe("option selection helpers", () => {
  it("maps selected option ids to per-group selection", () => {
    expect(optionSelectionFromOptionIds(PRODUCT, [200, 100, 300])).toEqual({
      size: 100,
      sides: 200,
    });
  });

  it("turns a per-group selection back into ordered option ids", () => {
    expect(
      selectedOptionIdsFromSelection(PRODUCT, { sides: 200, size: 101 })
    ).toEqual([101, 200]);
    expect(selectedOptionIdsFromSelection(PRODUCT, {})).toEqual([]);
  });

  it("derives labels in group order", () => {
    expect(optionLabelsForIds(PRODUCT, [200, 100])).toEqual([
      "3.5 x 2",
      "1 Side",
    ]);
  });

  it("extracts option ids from stored options JSON", () => {
    expect(
      optionIdsFromStoredOptions({ optionIds: [100, 200], labels: [] })
    ).toEqual([100, 200]);
    expect(optionIdsFromStoredOptions({ labels: ["x"] })).toEqual([]);
    expect(optionIdsFromStoredOptions(null)).toEqual([]);
  });
});

describe("completeSelection", () => {
  it("builds the complete combination with the quantity option id", () => {
    const result = completeSelection(PRODUCT, [100, 200], 250);
    expect(result).toEqual({
      ok: true,
      fullOptionIds: [100, 200, 301],
      selectedOptionIds: [100, 200],
    });
  });

  it("requires one option per non-qty group", () => {
    const result = completeSelection(PRODUCT, [100], 100);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("incomplete");
      expect(result.error).toContain("Sides");
    }
  });

  it("rejects unknown option ids and bad quantities", () => {
    const unknown = completeSelection(PRODUCT, [100, 999], 100);
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) {
      expect(unknown.reason).toBe("invalid");
      expect(unknown.error).toContain("Invalid selection");
    }

    const badQuantity = completeSelection(PRODUCT, [100, 200], 123);
    expect(badQuantity.ok).toBe(false);
  });
});

describe("priceOrderItemCombination", () => {
  it("applies the default markup and splits unit price from line total", () => {
    const result = priceOrderItemCombination({
      product: PRODUCT,
      category: SNAPSHOT.categories[0],
      priceRows: SNAPSHOT.prices["10"],
      defaultMarkup: SNAPSHOT.defaultMarkup,
      optionIds: [100, 200],
      quantity: 100,
      designService: false,
    });
    expect(result).toMatchObject({
      ok: true,
      lineTotal: 80,
      unitPrice: 0.8,
      designFee: 0,
      selectedOptionIds: [100, 200],
      fullOptionIds: [100, 200, 300],
      labels: ["3.5 x 2", "1 Side"],
    });
  });

  it("uses priceOverride as the final retail line total (no markup)", () => {
    const result = priceOrderItemCombination({
      product: PRODUCT,
      category: SNAPSHOT.categories[0],
      priceRows: SNAPSHOT.prices["10"],
      defaultMarkup: SNAPSHOT.defaultMarkup,
      optionIds: [100, 200],
      quantity: 250,
      designService: false,
    });
    expect(result).toMatchObject({
      ok: true,
      lineTotal: 150,
      unitPrice: 0.6,
    });
  });

  it("prefers the per-product markup over the default markup", () => {
    const result = priceOrderItemCombination({
      product: SNAPSHOT.products[1],
      category: SNAPSHOT.categories[0],
      priceRows: SNAPSHOT.prices["11"],
      defaultMarkup: 1.6,
      optionIds: [],
      quantity: 50,
      designService: false,
    });
    expect(result).toMatchObject({ ok: true, lineTotal: 20, unitPrice: 0.4 });
  });

  it("adds the category design fee only when the add-on is chosen", () => {
    const withDesign = priceOrderItemCombination({
      product: PRODUCT,
      category: SNAPSHOT.categories[0],
      priceRows: SNAPSHOT.prices["10"],
      defaultMarkup: SNAPSHOT.defaultMarkup,
      optionIds: [100, 200],
      quantity: 100,
      designService: true,
    });
    expect(withDesign).toMatchObject({
      ok: true,
      lineTotal: 80,
      designFee: 25,
    });
  });

  it("rejects a combination with no stored price row", () => {
    const result = priceOrderItemCombination({
      product: PRODUCT,
      category: SNAPSHOT.categories[0],
      priceRows: SNAPSHOT.prices["10"],
      defaultMarkup: SNAPSHOT.defaultMarkup,
      optionIds: [101, 200],
      quantity: 250,
      designService: false,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("no-price");
      expect(result.error).toContain("No stored price");
      expect(result.error).toContain("price refresh");
    }
  });

  it("rejects illegal option ids", () => {
    const result = priceOrderItemCombination({
      product: PRODUCT,
      category: SNAPSHOT.categories[0],
      priceRows: SNAPSHOT.prices["10"],
      defaultMarkup: SNAPSHOT.defaultMarkup,
      optionIds: [999, 200],
      quantity: 100,
      designService: false,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("invalid");
      expect(result.error).toContain("Invalid selection");
    }
  });
});

describe("snapshot pricing + stored item fields", () => {
  it("prices a selection from the snapshot", () => {
    const result = priceSnapshotItem(SNAPSHOT, PRODUCT, [100, 200], 100, false);
    expect(result).toMatchObject({ ok: true, lineTotal: 80, unitPrice: 0.8 });
  });

  it("builds the checkout-compatible stored item fields", () => {
    const pricing = priceSnapshotItem(SNAPSHOT, PRODUCT, [100, 200], 100, true);
    if (!pricing.ok) throw new Error("expected pricing");
    expect(catalogItemFields(10, 100, pricing)).toEqual({
      product: 10,
      quantity: 100,
      options: { optionIds: [100, 200], labels: ["3.5 x 2", "1 Side"] },
      unitPrice: 0.8,
      lineTotal: 80,
      designFee: 25,
      priceSource: "catalog",
    });
  });

  it("resolves design fees and selected state", () => {
    expect(designFeeForCategory({ slug: "business-cards" })).toBe(25);
    expect(designFeeForCategory(null)).toBe(0);
    expect(isDesignServiceSelected({ designFee: 25 })).toBe(true);
    expect(isDesignServiceSelected({ designFee: 0 })).toBe(false);
    expect(isDesignServiceSelected({ designFee: null })).toBe(false);
  });
});

describe("applySingletonSelections", () => {
  const SINGLE_SNAPSHOT: CatalogueSnapshot = {
    categories: [
      { id: 1, name: "Only Category", slug: "only", designFee: null },
    ],
    products: [
      {
        id: 30,
        name: "Only Product",
        slug: "only-product",
        categoryId: 1,
        optionGroups: [
          {
            group: "size",
            label: "Size",
            values: [
              { optionId: 600, value: "Small" },
              { optionId: 601, value: "Large" },
            ],
          },
          {
            group: "sides",
            label: "Sides",
            values: [{ optionId: 700, value: "1 Side" }],
          },
          {
            group: "qty",
            label: "Quantity",
            values: [{ optionId: 800, value: "100" }],
          },
        ],
        minQuantity: 100,
        maxQuantity: 100,
      },
    ],
    prices: {},
    defaultMarkup: 1.6,
    printFiles: [],
  };

  it("preselects single category, product, option group and quantity", () => {
    const result = applySingletonSelections({ snapshot: SINGLE_SNAPSHOT });
    expect(result.categoryId).toBe(1);
    expect(result.productId).toBe(30);
    expect(result.selection).toEqual({ sides: 700 });
    expect(result.optionIds).toEqual([700]);
    expect(result.quantity).toBe(100);
  });

  it("leaves multi-option steps unselected", () => {
    const result = applySingletonSelections({
      snapshot: SNAPSHOT,
      categoryId: 1,
    });
    // Two categories: requested category is valid; two products in it: no
    // product is forced; nothing cascades.
    expect(result.categoryId).toBe(1);
    expect(result.productId).toBeNull();
    expect(result.selection).toEqual({});
    expect(result.optionIds).toEqual([]);
    expect(result.quantity).toBeNull();

    // Product 10 has a multi-value size and multi-value quantity, but a
    // single-value sides group: only the singleton is picked.
    const withProduct = applySingletonSelections({
      snapshot: SNAPSHOT,
      categoryId: 1,
      productId: 10,
    });
    expect(withProduct.selection).toEqual({ sides: 200 });
    expect(withProduct.optionIds).toEqual([200]);
    expect(withProduct.quantity).toBeNull();
  });

  it("resets dependent selections when the parent changes", () => {
    // Category changed to Flyers (2): product 20 is the only product and its
    // single qty step is preselected; old category-1 picks are dropped.
    const categoryChange = applySingletonSelections({
      snapshot: SNAPSHOT,
      categoryId: 2,
      productId: null,
      selection: { size: 100, sides: 200 },
      quantity: 250,
    });
    expect(categoryChange.categoryId).toBe(2);
    expect(categoryChange.productId).toBe(20);
    expect(categoryChange.selection).toEqual({});
    expect(categoryChange.optionIds).toEqual([]);
    expect(categoryChange.quantity).toBe(100);

    // Product changed within the same category: a product from another
    // category is discarded and re-resolved from the category's singletons.
    const staleProduct = applySingletonSelections({
      snapshot: SNAPSHOT,
      categoryId: 2,
      productId: 10,
      selection: { size: 100 },
      quantity: 250,
    });
    expect(staleProduct.productId).toBe(20);
    expect(staleProduct.selection).toEqual({});
    expect(staleProduct.quantity).toBe(100);
  });

  it("keeps explicit user choices that are still valid", () => {
    const result = applySingletonSelections({
      snapshot: SNAPSHOT,
      categoryId: 1,
      productId: 10,
      selection: { size: 101 },
      quantity: 250,
    });
    expect(result.productId).toBe(10);
    expect(result.selection).toEqual({ size: 101, sides: 200 });
    expect(result.optionIds).toEqual([101, 200]);
    expect(result.quantity).toBe(250);
  });

  it("drops invalid picks and falls back to singletons", () => {
    const result = applySingletonSelections({
      snapshot: SNAPSHOT,
      categoryId: 1,
      productId: 10,
      selection: { size: 999, sides: 999 },
      quantity: 123,
    });
    expect(result.selection).toEqual({ sides: 200 });
    expect(result.optionIds).toEqual([200]);
    expect(result.quantity).toBeNull();

    const noCategory = applySingletonSelections({
      snapshot: SINGLE_SNAPSHOT,
      categoryId: 999,
    });
    expect(noCategory.categoryId).toBe(1);
    expect(noCategory.productId).toBe(30);
  });
});
