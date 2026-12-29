import { describe, expect, it } from "vitest";
import {
  MAX_DISPLAY_QUERY_LENGTH,
  MAX_QUERY_LENGTH,
  type SearchableCategory,
  capQuery,
  cleanQuery,
  normalizeQuery,
  searchCatalog,
  searchResultsHref,
  toSearchIndex,
  truncateQuery,
  typeaheadRows,
} from "./search";

type TestProduct = {
  slug: string;
  name: string;
  description?: string | null;
  image?: string | null;
  fromPrice?: number | null;
};

type TestCategory = SearchableCategory<TestProduct> & { featured?: boolean };

function product(
  slug: string,
  name: string,
  overrides: Partial<TestProduct> = {}
): TestProduct {
  return {
    slug,
    name,
    description: null,
    image: null,
    fromPrice: 19,
    ...overrides,
  };
}

const CATALOG: TestCategory[] = [
  {
    slug: "business-cards",
    name: "Business Cards",
    description: null,
    blurb: "Matte, gloss UV & laminated",
    image: "/images/categories/business-cards.webp",
    fromPrice: 19,
    products: [
      product("business-cards-16pt-aq", "Business Cards 16pt + AQ"),
      product("business-cards-16pt-uv", "Business Cards 16pt + UV"),
      product("business-cards-14pt-aq", "Business Cards 14pt + AQ"),
    ],
  },
  {
    slug: "flyers",
    name: "Flyers",
    description: null,
    blurb: "Full colour, single or double sided",
    image: "/images/categories/flyers.webp",
    fromPrice: 29,
    products: [
      product("flyers-100lb-gloss-text", "Flyers 100lb Gloss Text", {
        fromPrice: 29,
      }),
      product("flyers-100lb-matte", "Flyers 100lb + Matte Finish", {
        fromPrice: 39,
      }),
      product("flyers-80lb-gloss", "Flyers 80lb Gloss", { fromPrice: 25 }),
    ],
  },
  {
    slug: "banners-signage",
    name: "Banners & Signage",
    description: null,
    blurb: "Roll-ups, vinyl & foam board",
    image: null,
    fromPrice: 59,
    products: [
      product("4mm-coroplast-yard-signs", "4mm Coroplast (Yard Signs)", {
        description: "Coroplast yard sign with H-stake",
        fromPrice: 59,
      }),
    ],
  },
  {
    slug: "ncr-forms",
    name: "NCR Forms",
    description: "Carbonless copy forms for work orders.",
    blurb: "Carbonless 2 & 3 part",
    image: null,
    fromPrice: 45,
    products: [
      product("ncr-forms-2-part", "NCR Forms 2-Part", {
        description: "Carbonless work orders in 2 or 3 parts",
      }),
    ],
  },
];

type NamedHit = {
  product?: { name: string } | null;
  category?: { name: string } | null;
};

function names(hits: NamedHit[]): string[] {
  return hits.map((hit) => hit.product?.name ?? hit.category?.name ?? "");
}

describe("query normalisation and display truncation", () => {
  it("trims, lower-cases and collapses whitespace for matching", () => {
    expect(normalizeQuery("  Flyers   100LB \n")).toBe("flyers 100lb");
  });

  it("keeps original casing while cleaning the display query", () => {
    expect(cleanQuery("  Business   Cards ")).toBe("Business Cards");
  });

  it("leaves short queries untouched and ellipsises long ones", () => {
    expect(truncateQuery("business cards")).toBe("business cards");
    const long = `  ${"a".repeat(120)}  `;
    const shown = truncateQuery(long);
    expect(shown).toBe(`${"a".repeat(MAX_DISPLAY_QUERY_LENGTH)}…`);
    expect(shown.length).toBe(MAX_DISPLAY_QUERY_LENGTH + 1);
  });

  it("accepts a custom display length", () => {
    expect(truncateQuery("business cards", 8)).toBe("business…");
  });

  it("caps an overlong query at MAX_QUERY_LENGTH for echoes", () => {
    const long = `  flyers ${"x".repeat(500)}  `;
    const capped = capQuery(long);
    expect(capped).toHaveLength(MAX_QUERY_LENGTH);
    expect(capped.startsWith("flyers xxx")).toBe(true);
    expect(capped.endsWith(" ")).toBe(false);
    expect(capQuery("business cards")).toBe("business cards");
    expect(capQuery("   ")).toBe("");
  });
});

describe("searchCatalog matching matrix", () => {
  it("finds products for `16pt` (previously returned nothing)", () => {
    const results = searchCatalog(CATALOG, "16pt");
    expect(names(results.products)).toEqual([
      "Business Cards 16pt + AQ",
      "Business Cards 16pt + UV",
    ]);
    expect(results.products[0].href).toBe(
      "/print-products/business-cards/business-cards-16pt-aq"
    );
    expect(results.products[0].category.name).toBe("Business Cards");
    expect(results.products[0].category.image).toBe(
      "/images/categories/business-cards.webp"
    );
    expect(results.categories).toEqual([]);
    expect(results.total).toBe(2);
  });

  it("finds the 100lb flyers for `flyers 100lb` (token AND match)", () => {
    const results = searchCatalog(CATALOG, "flyers 100lb");
    expect(names(results.products)).toEqual([
      "Flyers 100lb Gloss Text",
      "Flyers 100lb + Matte Finish",
    ]);
  });

  it("finds the coroplast yard signs for `coroplast` and `yard sign`", () => {
    for (const query of ["coroplast", "yard sign", "YARD   SIGN"]) {
      const results = searchCatalog(CATALOG, query);
      expect(names(results.products)).toEqual(["4mm Coroplast (Yard Signs)"]);
      expect(results.products[0].href).toBe(
        "/print-products/banners-signage/4mm-coroplast-yard-signs"
      );
    }
  });

  it("matches categories and all their products for `business cards`", () => {
    const results = searchCatalog(CATALOG, "business cards");
    expect(names(results.categories)).toEqual(["Business Cards"]);
    expect(results.categories[0].href).toBe("/print-products/business-cards");
    expect(names(results.products)).toEqual([
      "Business Cards 16pt + AQ",
      "Business Cards 16pt + UV",
      "Business Cards 14pt + AQ",
    ]);
  });

  it("matches `gloss` in product names and in the category blurb", () => {
    const results = searchCatalog(CATALOG, "gloss");
    // Name matches (score 200) rank above description/blurb-only matches.
    expect(results.products.map((hit) => hit.product.slug)).toEqual([
      "flyers-100lb-gloss-text",
      "flyers-80lb-gloss",
    ]);
    expect(names(results.categories)).toEqual(["Business Cards"]);
  });

  it("AND-matches tokens across a product's description and category name", () => {
    const results = searchCatalog(CATALOG, "carbonless work orders");
    expect(names(results.categories)).toEqual(["NCR Forms"]);
    expect(names(results.products)).toEqual(["NCR Forms 2-Part"]);
  });

  it("is case-insensitive and whitespace-tolerant", () => {
    expect(names(searchCatalog(CATALOG, "  FLYERS   100LB ").products)).toEqual(
      ["Flyers 100lb Gloss Text", "Flyers 100lb + Matte Finish"]
    );
  });

  it("returns no hits for an unmatched or empty query", () => {
    expect(searchCatalog(CATALOG, "zzzzzzzz").total).toBe(0);
    expect(searchCatalog(CATALOG, "   ").total).toBe(0);
    expect(searchCatalog(CATALOG, "").total).toBe(0);
  });

  it("is deterministic across repeated calls", () => {
    const first = searchCatalog(CATALOG, "flyers");
    const second = searchCatalog(CATALOG, "flyers");
    expect(second.products.map((hit) => hit.href)).toEqual(
      first.products.map((hit) => hit.href)
    );
  });
});

describe("ranking", () => {
  it("ranks name-prefix above name-contains above description-only matches", () => {
    const categories: TestCategory[] = [
      {
        slug: "signs",
        name: "Signs",
        blurb: null,
        products: [
          product("desc-only", "Rigid Board", {
            description: "Great for yard sign projects",
          }),
          product("contains", "Premium Yard Sign Kit"),
          product("prefix", "Yard Sign 4mm Coroplast"),
        ],
      },
    ];
    const results = searchCatalog(categories, "yard sign");
    expect(results.products.map((hit) => hit.product.slug)).toEqual([
      "prefix",
      "contains",
      "desc-only",
    ]);
  });

  it("keeps catalogue order for equal scores", () => {
    const results = searchCatalog(CATALOG, "flyers 100lb");
    expect(results.products.map((hit) => hit.product.slug)).toEqual([
      "flyers-100lb-gloss-text",
      "flyers-100lb-matte",
    ]);
  });
});

describe("typeaheadRows", () => {
  it("lists matched products first, then categories, capped at the limit", () => {
    const results = searchCatalog(CATALOG, "business cards");
    const rows = typeaheadRows(results, 2);
    expect(rows).toHaveLength(2);
    expect(rows.every((row) => row.kind === "product")).toBe(true);
  });

  it("fills remaining rows with matched categories", () => {
    const results = searchCatalog(CATALOG, "gloss");
    // Two products + one category → with limit 6 all fit, products first.
    const rows = typeaheadRows(results, 6);
    expect(rows.map((row) => row.kind)).toEqual([
      "product",
      "product",
      "category",
    ]);
  });

  it("defaults to six rows and never exceeds the limit", () => {
    const big: TestCategory[] = [
      {
        slug: "cards",
        name: "Cards",
        blurb: null,
        products: Array.from({ length: 10 }, (_, index) =>
          product(`card-${index}`, `Card ${index}`)
        ),
      },
    ];
    const rows = typeaheadRows(searchCatalog(big, "card"));
    expect(rows).toHaveLength(6);
  });

  it("returns no rows for an empty query", () => {
    expect(typeaheadRows(searchCatalog(CATALOG, ""))).toEqual([]);
  });
});

describe("searchResultsHref", () => {
  it("builds the /search?q= URL with the query encoded", () => {
    expect(searchResultsHref("business cards")).toBe(
      "/search?q=business%20cards"
    );
    expect(searchResultsHref("  ")).toBe("/search");
  });
});

describe("toSearchIndex", () => {
  it("projects the catalogue to the fields search reads and drops pricing tables", () => {
    const catalog = [
      {
        id: 1,
        name: "Business Cards",
        slug: "business-cards",
        description: null,
        blurb: "Matte, gloss UV & laminated",
        image: "/images/categories/business-cards.webp",
        fromPrice: 19,
        featured: true,
        products: [
          {
            ...product("business-cards-16pt-aq", "Business Cards 16pt + AQ", {
              fromPrice: 49,
              image: "/images/products/business-cards-16pt-aq.webp",
            }),
            id: 11,
            sinaLiteProductId: "11",
            basePrice: 49,
            minQuantity: 250,
            maxQuantity: 5000,
            markup: 2.5,
            optionGroups: [
              {
                group: "qty",
                label: "Quantity",
                values: [
                  { optionId: 1, value: "250" },
                  { optionId: 2, value: "500" },
                ],
              },
            ],
          },
        ],
      },
    ];

    const index = toSearchIndex(catalog);

    expect(index).toEqual([
      {
        slug: "business-cards",
        name: "Business Cards",
        description: null,
        blurb: "Matte, gloss UV & laminated",
        image: "/images/categories/business-cards.webp",
        fromPrice: 19,
        products: [
          {
            slug: "business-cards-16pt-aq",
            name: "Business Cards 16pt + AQ",
            description: null,
            image: "/images/products/business-cards-16pt-aq.webp",
            fromPrice: 49,
          },
        ],
      },
    ]);
    // The slim index must not carry price option groups into the RSC payload.
    expect(JSON.stringify(index)).not.toContain("optionGroups");
    expect(JSON.stringify(index)).not.toContain("basePrice");
    // ...and still matches the same way the full catalogue did.
    expect(searchCatalog(index, "16pt").products).toHaveLength(1);
  });
});
