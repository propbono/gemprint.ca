import { getActiveCategories, getActiveProducts } from "@/lib/payload-data";
import { beforeEach, describe, expect, it, vi } from "vitest";
import sitemap from "./sitemap";

vi.mock("@/lib/payload-data", () => ({
  getActiveCategories: vi.fn(),
  getActiveProducts: vi.fn(),
}));

const mockedCategories = vi.mocked(getActiveCategories);
const mockedProducts = vi.mocked(getActiveProducts);

const MAIN_PAGE_URLS = [
  "https://gemprint.ca",
  "https://gemprint.ca/about",
  "https://gemprint.ca/contact-us",
  "https://gemprint.ca/print-products",
  "https://gemprint.ca/faq",
  "https://gemprint.ca/return-refund-policy",
];

describe("sitemap route", () => {
  beforeEach(() => {
    mockedCategories.mockReset();
    mockedProducts.mockReset();
  });

  it("builds entries from the live catalogue", async () => {
    mockedCategories.mockResolvedValue([
      {
        id: 1,
        name: "Business Cards",
        slug: "business-cards",
        updatedAt: "2026-05-01T00:00:00.000Z",
        createdAt: "2026-01-01T00:00:00.000Z",
      },
    ] as Awaited<ReturnType<typeof getActiveCategories>>);
    mockedProducts.mockResolvedValue([
      {
        id: 10,
        name: "AQ Business Cards",
        slug: "aq-business-cards",
        sinaLiteProductId: "sku-1",
        category: 1,
        active: true,
        updatedAt: "2026-05-15T00:00:00.000Z",
        createdAt: "2026-01-01T00:00:00.000Z",
      },
    ] as Awaited<ReturnType<typeof getActiveProducts>>);

    const entries = await sitemap();
    const urls = entries.map((entry) => entry.url);

    for (const main of MAIN_PAGE_URLS) {
      expect(urls).toContain(main);
    }
    expect(urls).toContain("https://gemprint.ca/print-products/business-cards");
    expect(urls).toContain(
      "https://gemprint.ca/print-products/business-cards/aq-business-cards"
    );
    expect(urls.some((url) => url.includes("/account"))).toBe(false);
    expect(urls.some((url) => url.includes("/cart"))).toBe(false);
    expect(urls.some((url) => url.includes("/checkout"))).toBe(false);
  });

  it("falls back to the main pages when the database read throws", async () => {
    mockedCategories.mockRejectedValue(new Error("database unreachable"));
    mockedProducts.mockRejectedValue(new Error("database unreachable"));

    const entries = await sitemap();
    expect(entries.map((entry) => entry.url)).toEqual(MAIN_PAGE_URLS);
  });

  it("falls back to the main pages when the catalogue is empty", async () => {
    // `getActiveCategories`/`getActiveProducts` swallow DB errors and return
    // [], so an unreachable DB at build time looks like an empty catalogue.
    mockedCategories.mockResolvedValue(
      [] as Awaited<ReturnType<typeof getActiveCategories>>
    );
    mockedProducts.mockResolvedValue(
      [] as Awaited<ReturnType<typeof getActiveProducts>>
    );

    const entries = await sitemap();
    expect(entries.map((entry) => entry.url)).toEqual(MAIN_PAGE_URLS);
  });
});
