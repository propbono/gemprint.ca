import type { Product, ProductCategory } from "@/payload-types";
import { describe, expect, it } from "vitest";
import {
  buildCatalog,
  buildQuickQuoteProducts,
  categoryFromPrice,
  categoryPageCardImage,
  defaultOptionId,
  isBusinessCardProduct,
  isQuantityGroup,
  matchesBusinessCardSize,
  orderOptionGroups,
  quickQuoteImage,
  toCatalogProduct,
  toStorefrontProduct,
  widgetDefaultOptionIds,
  widgetDefaultOptions,
  widgetDefaultQuantity,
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

  it("resolves the dedicated 16pt business-card photography from the shared mapping", () => {
    expect(
      toCatalogProduct(
        product(20, {
          slug: "business-cards-16pt-aq",
          image: "/images/products/business-cards.webp",
        }),
        1.6,
        "business-cards"
      ).image
    ).toBe("/images/products/business-cards-16pt-aq.webp");
    expect(
      toCatalogProduct(
        product(21, {
          slug: "business-cards-16pt-uv",
          image: "/images/products/business-cards.webp",
        }),
        1.6,
        "business-cards"
      ).image
    ).toBe("/images/products/business-cards-16pt-uv.webp");
  });

  it("keeps the 14pt business cards on the original category photo", () => {
    for (const slug of [
      "business-cards-14pt-aq",
      "business-cards-14pt-uv-high-gloss",
    ]) {
      expect(
        toCatalogProduct(
          product(22, { slug, image: "/images/products/business-cards.webp" }),
          1.6,
          "business-cards"
        ).image
      ).toBe("/images/products/business-cards.webp");
    }
  });
});

describe("categoryPageCardImage", () => {
  it("prefers the kit card photo over the shared mapping", () => {
    expect(
      categoryPageCardImage({
        copyImage: "/images/products/business-cards-flatlay.webp",
        slug: "business-cards-14pt-uv-high-gloss",
        categorySlug: "business-cards",
        image: "/images/products/business-cards.webp",
        fallbackImage: "/images/hero.webp",
      })
    ).toBe("/images/products/business-cards-flatlay.webp");
  });

  it("shows the new 16pt photography when the kit has no card copy", () => {
    expect(
      categoryPageCardImage({
        copyImage: null,
        slug: "business-cards-16pt-aq",
        categorySlug: "business-cards",
        image: "/images/products/business-cards.webp",
        fallbackImage: "/images/hero.webp",
      })
    ).toBe("/images/products/business-cards-16pt-aq.webp");
    expect(
      categoryPageCardImage({
        copyImage: null,
        slug: "business-cards-16pt-uv",
        categorySlug: "business-cards",
        image: "/images/products/business-cards.webp",
        fallbackImage: "/images/hero.webp",
      })
    ).toBe("/images/products/business-cards-16pt-uv.webp");
  });

  it("falls back to the category hero when nothing else resolves", () => {
    expect(
      categoryPageCardImage({
        copyImage: null,
        slug: "unknown-sku",
        categorySlug: "promotional-products",
        image: null,
        fallbackImage: "/images/hero.webp",
      })
    ).toBe("/images/hero.webp");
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

  it("prefers an already-computed fromPrice over basePrice", () => {
    expect(
      categoryFromPrice(
        [
          { basePrice: 50, markup: null, fromPrice: 12 },
          { basePrice: 5, markup: null },
        ],
        1.6
      )
    ).toBe(8);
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
    expect(withoutResolver[0].image).toBe("/images/products/flyers.webp");
  });

  it("maps the 16pt business cards onto their new photos for cards and the dropdown", () => {
    const categories = [category(1, "business-cards", "Business Cards")];
    const products = [
      product(20, {
        category: 1,
        slug: "business-cards-16pt-aq",
        image: "/images/products/business-cards.webp",
      }),
      product(21, {
        category: 1,
        slug: "business-cards-16pt-uv",
        image: "/images/products/business-cards.webp",
      }),
      product(22, {
        category: 1,
        slug: "business-cards-14pt-aq",
        image: "/images/products/business-cards.webp",
      }),
      product(23, {
        category: 1,
        slug: "business-cards-14pt-uv-high-gloss",
        image: "/images/products/business-cards.webp",
      }),
    ];
    const catalog = buildCatalog({ categories, products });
    const bySlug = new Map(
      catalog[0].products.map((item) => [item.slug, item.image])
    );
    expect(bySlug.get("business-cards-16pt-aq")).toBe(
      "/images/products/business-cards-16pt-aq.webp"
    );
    expect(bySlug.get("business-cards-16pt-uv")).toBe(
      "/images/products/business-cards-16pt-uv.webp"
    );
    expect(bySlug.get("business-cards-14pt-aq")).toBe(
      "/images/products/business-cards.webp"
    );
    expect(bySlug.get("business-cards-14pt-uv-high-gloss")).toBe(
      "/images/products/business-cards.webp"
    );
  });

  it("computes from-price from basePrice × markup (never from stored rows)", () => {
    const categories = [category(1, "flyers", "Flyers")];
    const products = [
      product(10, { category: 1, basePrice: 100, markup: null }),
      product(11, { category: 1, basePrice: 10, markup: null }),
    ];
    const catalog = buildCatalog({ categories, products });
    const byId = new Map(
      catalog[0].products.map((item) => [item.id, item.fromPrice])
    );
    expect(byId.get(10)).toBe(160); // 100 × 1.6
    expect(byId.get(11)).toBe(16); // 10 × 1.6
    expect(catalog[0].fromPrice).toBe(16);
  });

  it("applies the product markup over the default for the from-price", () => {
    const categories = [category(1, "flyers", "Flyers")];
    const products = [product(10, { category: 1, basePrice: 100, markup: 2 })];
    const catalog = buildCatalog({ categories, products });
    expect(catalog[0].products[0].fromPrice).toBe(200); // 100 × 2
    expect(catalog[0].fromPrice).toBe(200);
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

  it("sorts door hangers into the more-products group with its blurb", () => {
    const categories = [
      category(1, "business-cards", "Business Cards"),
      category(2, "door-hangers", "Door Hangers"),
    ];
    const products = [
      product(10, { category: 1 }),
      product(11, { category: 2, slug: "door-hangers-14pt-aq" }),
    ];
    const catalog = buildCatalog({ categories, products });
    expect(catalog.map((c) => c.slug)).toEqual([
      "business-cards",
      "door-hangers",
    ]);
    expect(catalog[1].featured).toBe(false);
    expect(catalog[1].blurb).toBe("Doorknob cut-outs, full colour");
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

describe("orderOptionGroups (stored order)", () => {
  function groups(...names: string[]) {
    return names.map((group) => ({ group, label: group, values: [] }));
  }

  it("keeps the stored group order (the seed already persists the display order)", () => {
    const ordered = orderOptionGroups(
      groups(
        "size",
        "Stock",
        "Coating",
        "Scoring",
        "Bundling",
        "Turnaround",
        "qty"
      )
    );
    expect(ordered.map((group) => group.group)).toEqual([
      "size",
      "Stock",
      "Coating",
      "Scoring",
      "Bundling",
      "Turnaround",
      "qty",
    ]);
  });

  it("never reorders or mutates the input and tolerates nullish input", () => {
    const input = groups("Turnaround", "size", "qty");
    const ordered = orderOptionGroups(input);
    expect(input.map((group) => group.group)).toEqual([
      "Turnaround",
      "size",
      "qty",
    ]);
    expect(ordered.map((group) => group.group)).toEqual([
      "Turnaround",
      "size",
      "qty",
    ]);
    expect(orderOptionGroups(null)).toEqual([]);
    expect(orderOptionGroups(undefined)).toEqual([]);
  });
});

describe("business card default size", () => {
  it("matches 3.5 x 2 in any spacing / quote / case variant", () => {
    expect(matchesBusinessCardSize("3.5 x 2")).toBe(true);
    expect(matchesBusinessCardSize("3.5x2")).toBe(true);
    expect(matchesBusinessCardSize('3.5" x 2"')).toBe(true);
    expect(matchesBusinessCardSize("3.5 X 2 IN")).toBe(true);
    expect(matchesBusinessCardSize('3.5" x 1.75"')).toBe(false);
    expect(matchesBusinessCardSize("2 x 3.5")).toBe(false);
  });

  it("prefers the 3.5 x 2 value for the Size group on business cards only", () => {
    const sizeGroup = {
      group: "size",
      label: "Size",
      values: [
        { optionId: 542, value: '3.5" x 1.75"' },
        { optionId: 4, value: '3.5" x 2"' },
      ],
    };
    expect(defaultOptionId(sizeGroup, { businessCardSize: true })).toBe(4);
    expect(defaultOptionId(sizeGroup)).toBe(542);
  });

  it("keeps first-value defaults for every other group", () => {
    const coating = {
      group: "Coating",
      label: "Coating",
      values: [
        { optionId: 40, value: "Gloss UV" },
        { optionId: 41, value: "Matte" },
      ],
    };
    expect(defaultOptionId(coating, { businessCardSize: true })).toBe(40);
  });

  it("detects business-card products by category or slug", () => {
    expect(isBusinessCardProduct({ slug: "anything" }, "business-cards")).toBe(
      true
    );
    expect(isBusinessCardProduct({ slug: "business-cards-14pt-aq" })).toBe(
      true
    );
    expect(isBusinessCardProduct({ slug: "flyers-100lb" }, "flyers")).toBe(
      false
    );
  });

  it("widgetDefaultOptions defaults business cards to 3.5 x 2, others to first", () => {
    const optionGroups = [
      {
        group: "size",
        label: "Size",
        values: [
          { optionId: 542, value: '3.5" x 1.75"' },
          { optionId: 4, value: '3.5" x 2"' },
        ],
      },
      {
        group: "qty",
        label: "Quantity",
        values: [{ optionId: 9, value: "100" }],
      },
    ];
    const cardOptions = widgetDefaultOptions(
      { slug: "business-cards-14pt-aq", optionGroups },
      "business-cards"
    );
    expect(cardOptions).toEqual({ size: 4 });
    // A non-business-card product that happens to have the same values takes
    // the first value.
    const signOptions = widgetDefaultOptions(
      { slug: "4mm-coroplast-yard-signs", optionGroups },
      "real-estate-signs"
    );
    expect(signOptions).toEqual({ size: 542 });
  });

  it("picks the lowest price break as the default quantity", () => {
    const product = {
      optionGroups: [
        {
          group: "qty",
          values: [
            { optionId: 15, value: "500" },
            { optionId: 9, value: "100" },
          ],
        },
      ],
    };
    expect(widgetDefaultQuantity(product)).toBe(100);
    expect(isQuantityGroup({ group: "qty" })).toBe(true);
    expect(isQuantityGroup({ group: "Quantity" })).toBe(true);
    expect(isQuantityGroup({ group: "Coating" })).toBe(false);
  });
});

describe("quickQuoteImage", () => {
  it("resolves the kit photo even when the DB image is null", () => {
    expect(
      quickQuoteImage({
        productSlug: "business-cards-14pt-aq",
        categorySlug: "business-cards",
        image: null,
      })
    ).toBe("/images/products/business-cards.webp");
    expect(
      quickQuoteImage({
        productSlug: "4mm-coroplast-yard-signs",
        categorySlug: "real-estate-signs",
        image: null,
      })
    ).toBe("/images/products/lawn-signs.webp");
  });

  it("falls back to the category kit photo, then the catalogue image", () => {
    expect(
      quickQuoteImage({
        productSlug: "unknown-sku",
        categorySlug: "postcards",
        image: "/images/old.png",
      })
    ).toBe("/images/products/postcards.webp");
    expect(
      quickQuoteImage({
        productSlug: "unknown-sku",
        categorySlug: "ncr-forms",
        image: "/images/old.png",
      })
    ).toBe("/images/products/ncr-forms.webp");
    expect(
      quickQuoteImage({
        productSlug: "unknown-sku",
        categorySlug: "promotional-products",
        image: "/images/old.png",
      })
    ).toBe("/images/old.png");
    expect(
      quickQuoteImage({
        productSlug: "unknown-sku",
        categorySlug: "promotional-products",
      })
    ).toBeNull();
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
