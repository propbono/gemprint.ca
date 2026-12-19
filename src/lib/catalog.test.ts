import type { Product, ProductCategory } from "@/payload-types";
import { describe, expect, it } from "vitest";
import {
  buildCatalog,
  buildQuickQuoteProducts,
  categoryFromPrice,
  toCatalogProduct,
  toStorefrontProduct,
  widgetDefaultOptionIds,
} from "./catalog";
import type { StorefrontProduct } from "./storefront";

function product(id: number, overrides: Partial<Product> = {}): Product {
  return {
    id,
    name: `Product ${id}`,
    slug: `product-${id}`,
    sinaLiteProductId: `sku-${id}`,
    category: 1,
    basePrice: 10,
    markup: null,
    active: true,
    image: null,
    description: null,
    updatedAt: "2026-01-01T00:00:00.000Z",
    createdAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function category(id: number, slug: string, name: string): ProductCategory {
  return {
    id,
    slug,
    name,
    description: null,
    updatedAt: "2026-01-01T00:00:00.000Z",
    createdAt: "2026-01-01T00:00:00.000Z",
  };
}

describe("toStorefrontProduct", () => {
  it("maps a Payload product into the storefront SKU shape", () => {
    const mapped = toStorefrontProduct(
      product(7, {
        name: "AQ Business Cards",
        slug: "aq-business-cards",
        sinaLiteProductId: "SKU-1",
        basePrice: 12.5,
        minQuantity: 250,
        maxQuantity: 2500,
        markup: 1.8,
        optionGroups: [
          {
            group: "size",
            label: "Size",
            values: [{ optionId: 4, value: "3.5 x 2 in" }],
          },
        ],
      })
    );
    expect(mapped.id).toBe(7);
    expect(mapped.sinaLiteProductId).toBe("SKU-1");
    expect(mapped.basePrice).toBe(12.5);
    expect(mapped.markup).toBe(1.8);
    expect(mapped.optionGroups?.[0].values?.[0]).toEqual({
      optionId: 4,
      value: "3.5 x 2 in",
    });
  });
});

describe("toCatalogProduct", () => {
  it("carries image and description alongside the storefront fields", () => {
    const mapped = toCatalogProduct(
      product(3, { image: "/images/x.webp", description: "desc" })
    );
    expect(mapped.image).toBe("/images/x.webp");
    expect(mapped.description).toBe("desc");
  });
});

describe("categoryFromPrice", () => {
  const cheap: Pick<StorefrontProduct, "basePrice" | "markup"> = {
    basePrice: 20,
    markup: null,
  };
  const pricey: Pick<StorefrontProduct, "basePrice" | "markup"> = {
    basePrice: 50,
    markup: null,
  };
  const unpriced: Pick<StorefrontProduct, "basePrice" | "markup"> = {
    basePrice: null,
    markup: null,
  };

  it("returns the cheapest live price across the category", () => {
    expect(categoryFromPrice([pricey, cheap], 1.6)).toBe(32);
  });

  it("ignores products with no live price", () => {
    expect(categoryFromPrice([unpriced, pricey], 1.6)).toBe(80);
  });

  it("returns null when nothing in the category is priced", () => {
    expect(categoryFromPrice([unpriced], 1.6)).toBeNull();
    expect(categoryFromPrice([], 1.6)).toBeNull();
  });
});

describe("buildCatalog", () => {
  it("groups products under their category and computes from-price", () => {
    const categories = [category(1, "flyers", "Flyers")];
    const products = [
      product(10, { category: 1, basePrice: 100, markup: 2 }),
      product(11, { category: 1, basePrice: 10, markup: null }),
      product(12, { category: 99, basePrice: 5 }), // orphan, ignored
    ];
    const catalog = buildCatalog({ categories, products });
    expect(catalog).toHaveLength(1);
    expect(catalog[0].slug).toBe("flyers");
    expect(catalog[0].fromPrice).toBe(16); // 10 × 1.6
    expect(catalog[0].products).toHaveLength(2);
  });

  it("resolves a display image from imageFor, then the first product image", () => {
    const categories = [category(1, "flyers", "Flyers")];
    const products = [
      product(10, { category: 1, image: "/images/flyer.webp" }),
    ];
    const withResolver = buildCatalog({
      categories,
      products,
      imageFor: () => "/images/cat.webp",
    });
    expect(withResolver[0].image).toBe("/images/cat.webp");

    const withoutResolver = buildCatalog({ categories, products });
    expect(withoutResolver[0].image).toBe("/images/flyer.webp");
  });

  it("orders featured categories before more-products before the rest", () => {
    const categories = [
      category(1, "promotional-products", "Promotional Products"),
      category(2, "business-cards", "Business Cards"),
      category(3, "flyers", "Flyers"),
      category(4, "custom", "Custom"),
    ];
    const products = [
      product(10, { category: 2 }),
      product(11, { category: 3 }),
      product(12, { category: 1 }),
      product(13, { category: 4 }),
    ];
    const catalog = buildCatalog({ categories, products });
    expect(catalog.map((c) => c.slug)).toEqual([
      "business-cards",
      "flyers",
      "promotional-products",
      "custom",
    ]);
    expect(catalog[0].featured).toBe(true);
    expect(catalog[2].featured).toBe(false);
  });
});

describe("buildQuickQuoteProducts", () => {
  it("returns only the four fixed SKUs that exist, in kit order", () => {
    const categories = [
      category(1, "business-cards", "Business Cards"),
      category(2, "flyers", "Flyers"),
      category(3, "postcards", "Postcards"),
      category(4, "real-estate-signs", "Real Estate Signs"),
    ];
    const products = [
      product(10, {
        category: 1,
        slug: "business-cards-14pt-aq",
        name: "Business Cards 14pt + AQ",
      }),
      product(11, {
        category: 2,
        slug: "flyers-100lb-gloss-text",
        name: "Flyers 100lb Gloss Text",
      }),
      // postcards fixed SKU missing → dropped
      product(13, {
        category: 4,
        slug: "4mm-coroplast-yard-signs",
        name: "4mm Coroplast (Yard Signs)",
      }),
    ];
    const catalog = buildCatalog({ categories, products });
    const quote = buildQuickQuoteProducts(catalog);
    expect(quote.map((c) => c.shortName)).toEqual(["Cards", "Flyers", "Signs"]);
    expect(quote[0].product.slug).toBe("business-cards-14pt-aq");
    expect(quote[0].categorySlug).toBe("business-cards");
  });

  it("keeps exactly one product per tab (no category→product mapping)", () => {
    const categories = [
      category(1, "business-cards", "Business Cards"),
      category(2, "flyers", "Flyers"),
      category(3, "postcards", "Postcards"),
      category(4, "real-estate-signs", "Real Estate Signs"),
    ];
    const products = [
      product(10, {
        category: 1,
        slug: "business-cards-14pt-aq",
        name: "Business Cards 14pt + AQ",
      }),
      product(99, {
        category: 1,
        slug: "business-cards-14pt-uv",
        name: "Business Cards 14pt + UV",
      }),
      product(11, {
        category: 2,
        slug: "flyers-100lb-gloss-text",
        name: "Flyers 100lb Gloss Text",
      }),
      product(12, {
        category: 3,
        slug: "postcards-14pt-aq",
        name: "Postcards 14PT + AQ",
      }),
      product(13, {
        category: 4,
        slug: "4mm-coroplast-yard-signs",
        name: "4mm Coroplast (Yard Signs)",
      }),
    ];
    const catalog = buildCatalog({ categories, products });
    const quote = buildQuickQuoteProducts(catalog);
    expect(quote).toHaveLength(4);
    // The non-selected business-card SKU must not leak into the tab.
    expect(quote[0].product.slug).toBe("business-cards-14pt-aq");
  });
});

describe("widgetDefaultOptionIds", () => {
  it("picks the first option of every non-qty group, excluding quantity", () => {
    const optionGroups = [
      { group: "size", values: [{ optionId: 4, value: "3.5 x 2" }] },
      { group: "qty", values: [{ optionId: 9, value: "250" }] },
      { group: "Turnaround", values: [{ optionId: 11, value: "Standard" }] },
    ];
    expect(widgetDefaultOptionIds(optionGroups)).toEqual([4, 11]);
  });

  it("applies explicit overrides for a group", () => {
    const optionGroups = [
      { group: "size", values: [{ optionId: 4, value: "3.5 x 2" }] },
      { group: "Turnaround", values: [{ optionId: 11, value: "Standard" }] },
    ];
    expect(widgetDefaultOptionIds(optionGroups, { Turnaround: 12 })).toEqual([
      4, 12,
    ]);
  });

  it("returns an empty array for missing groups", () => {
    expect(widgetDefaultOptionIds(null)).toEqual([]);
    expect(widgetDefaultOptionIds(undefined)).toEqual([]);
  });
});
