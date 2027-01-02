import { describe, expect, it } from "vitest";
import {
  SITE_URL,
  SITEMAP_URL,
  buildSitemapEntries,
  mainPageEntries,
  type SitemapCategory,
  type SitemapProduct,
} from "./sitemap";

const NOW = new Date("2026-06-01T12:00:00.000Z");

function category(
  id: number,
  slug: string,
  overrides: Partial<SitemapCategory> = {}
): SitemapCategory {
  return {
    id,
    slug,
    updatedAt: "2026-05-01T00:00:00.000Z",
    createdAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function product(
  slug: string,
  categoryId: number | null,
  overrides: Partial<SitemapProduct> = {}
): SitemapProduct {
  return {
    slug,
    active: true,
    category: categoryId,
    updatedAt: "2026-05-15T00:00:00.000Z",
    createdAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function urls(entries: ReturnType<typeof buildSitemapEntries>): string[] {
  return entries.map((entry) => entry.url);
}

describe("sitemap constants", () => {
  it("uses the canonical gemprint.ca base without trailing slashes", () => {
    expect(SITE_URL).toBe("https://gemprint.ca");
    expect(SITEMAP_URL).toBe("https://gemprint.ca/sitemap.xml");
  });
});

describe("mainPageEntries", () => {
  it("lists only the public marketing pages", () => {
    expect(urls(mainPageEntries())).toEqual([
      "https://gemprint.ca",
      "https://gemprint.ca/about",
      "https://gemprint.ca/contact-us",
      "https://gemprint.ca/print-products",
      "https://gemprint.ca/faq",
      "https://gemprint.ca/return-refund-policy",
    ]);
    for (const entry of mainPageEntries()) {
      expect(entry.lastModified).toBeUndefined();
    }
  });

  it("never includes private/customer pages", () => {
    const all = urls(mainPageEntries()).join(" ");
    expect(all).not.toContain("/account");
    expect(all).not.toContain("/cart");
    expect(all).not.toContain("/checkout");
    expect(all).not.toContain("/confirmation");
  });
});

describe("buildSitemapEntries", () => {
  it("includes main pages, existing categories and active products with their category path", () => {
    const entries = buildSitemapEntries({
      categories: [category(1, "business-cards"), category(2, "flyers")],
      products: [
        product("aq-business-cards", 1),
        product("flyers-100lb-gloss-text", 2),
      ],
      now: NOW,
    });

    expect(urls(entries)).toEqual([
      "https://gemprint.ca",
      "https://gemprint.ca/about",
      "https://gemprint.ca/contact-us",
      "https://gemprint.ca/print-products",
      "https://gemprint.ca/faq",
      "https://gemprint.ca/return-refund-policy",
      "https://gemprint.ca/print-products/business-cards",
      "https://gemprint.ca/print-products/flyers",
      "https://gemprint.ca/print-products/business-cards/aq-business-cards",
      "https://gemprint.ca/print-products/flyers/flyers-100lb-gloss-text",
    ]);
  });

  it("excludes inactive and orphaned products", () => {
    const entries = buildSitemapEntries({
      categories: [category(1, "business-cards")],
      products: [
        product("active-card", 1),
        product("inactive-card", 1, { active: false }),
        product("uncategorised-card", null),
        product("missing-category-card", 99),
      ],
      now: NOW,
    });

    const productUrls = urls(entries).filter((url) =>
      url.includes("/print-products/business-cards/")
    );
    expect(productUrls).toEqual([
      "https://gemprint.ca/print-products/business-cards/active-card",
    ]);
  });

  it("drops stale legacy categories that are not in the live catalogue", () => {
    const entries = buildSitemapEntries({
      categories: [category(1, "business-cards"), category(2, "ncr-forms")],
      products: [],
      allowedCategorySlugs: [
        "business-cards",
        "flyers",
        "election-signs",
        "promotional-products",
        "ncr-forms",
      ],
      now: NOW,
    });

    const categoryUrls = urls(entries).filter((url) =>
      url.startsWith("https://gemprint.ca/print-products/")
    );
    expect(categoryUrls).toEqual([
      "https://gemprint.ca/print-products/business-cards",
      "https://gemprint.ca/print-products/ncr-forms",
    ]);
    expect(urls(entries)).not.toContain(
      "https://gemprint.ca/print-products/election-signs"
    );
    expect(urls(entries)).not.toContain(
      "https://gemprint.ca/print-products/promotional-products"
    );
  });

  it("skips DB categories that have no storefront route, and their products", () => {
    const entries = buildSitemapEntries({
      categories: [category(1, "business-cards"), category(7, "ghost-cat")],
      products: [product("card-1", 1), product("ghost-1", 7)],
      allowedCategorySlugs: ["business-cards", "flyers"],
      now: NOW,
    });

    const all = urls(entries);
    expect(all).toContain("https://gemprint.ca/print-products/business-cards");
    expect(all).toContain(
      "https://gemprint.ca/print-products/business-cards/card-1"
    );
    expect(all.some((url) => url.includes("ghost"))).toBe(false);
  });

  it("resolves a populated category object relationship", () => {
    const entries = buildSitemapEntries({
      categories: [category(1, "business-cards")],
      products: [
        product("populated-card", null, {
          category: { id: 1 },
        }),
      ],
      now: NOW,
    });

    expect(urls(entries)).toContain(
      "https://gemprint.ca/print-products/business-cards/populated-card"
    );
  });

  it("uses real updatedAt/createdAt for lastModified and falls back to now", () => {
    const entries = buildSitemapEntries({
      categories: [
        category(1, "business-cards", {
          updatedAt: "2026-05-10T00:00:00.000Z",
        }),
        category(2, "flyers", {
          updatedAt: null,
          createdAt: "2026-02-02T00:00:00.000Z",
        }),
        category(3, "postcards", { updatedAt: null, createdAt: null }),
      ],
      products: [
        product("card-1", 1, { updatedAt: "2026-05-20T00:00:00.000Z" }),
        product("flyer-1", 2, { updatedAt: "not-a-date", createdAt: null }),
      ],
      now: NOW,
    });

    const byUrl = new Map(entries.map((entry) => [entry.url, entry]));
    expect(
      byUrl.get("https://gemprint.ca/print-products/business-cards")
        ?.lastModified
    ).toEqual(new Date("2026-05-10T00:00:00.000Z"));
    expect(
      byUrl.get("https://gemprint.ca/print-products/flyers")?.lastModified
    ).toEqual(new Date("2026-02-02T00:00:00.000Z"));
    expect(
      byUrl.get("https://gemprint.ca/print-products/postcards")?.lastModified
    ).toEqual(NOW);
    expect(
      byUrl.get("https://gemprint.ca/print-products/business-cards/card-1")
        ?.lastModified
    ).toEqual(new Date("2026-05-20T00:00:00.000Z"));
    expect(
      byUrl.get("https://gemprint.ca/print-products/flyers/flyer-1")
        ?.lastModified
    ).toEqual(NOW);
  });

  it("omits lastModified on main pages while keeping catalogue timestamps", () => {
    const entries = buildSitemapEntries({
      categories: [category(1, "business-cards")],
      products: [product("card-1", 1)],
      now: NOW,
    });
    const byUrl = new Map(entries.map((entry) => [entry.url, entry]));
    for (const entry of mainPageEntries()) {
      expect(byUrl.get(entry.url)?.lastModified).toBeUndefined();
    }
    expect(
      byUrl.get("https://gemprint.ca/print-products/business-cards")
        ?.lastModified
    ).toEqual(new Date("2026-05-01T00:00:00.000Z"));
    expect(
      byUrl.get("https://gemprint.ca/print-products/business-cards/card-1")
        ?.lastModified
    ).toEqual(new Date("2026-05-15T00:00:00.000Z"));
  });

  it("falls back to the main pages only when the catalogue is empty", () => {
    const entries = buildSitemapEntries({ now: NOW });
    expect(urls(entries)).toEqual(urls(mainPageEntries()));
  });
});
