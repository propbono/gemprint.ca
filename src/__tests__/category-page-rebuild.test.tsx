import Category, {
  generateMetadata,
} from "@/app/(public)/print-products/[category]/page";
import {
  getActiveCategories,
  getActiveProducts,
  getActiveProductsByCategory,
  getPricing,
} from "@/lib/payload-data";
import type { Product, ProductCategory } from "@/payload-types";
import { render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/payload-data", () => ({
  getActiveCategories: vi.fn(),
  getActiveProducts: vi.fn(),
  getActiveProductsByCategory: vi.fn(),
  getPricing: vi.fn(),
  getProductPriceRowsForProducts: vi.fn(async () => new Map()),
}));

const businessCardsCategory = {
  id: 1,
  name: "Business Cards",
  slug: "business-cards",
  description: null,
  updatedAt: "2026-01-01T00:00:00.000Z",
  createdAt: "2026-01-01T00:00:00.000Z",
} as ProductCategory;

const flyersCategory = {
  id: 2,
  name: "Flyers",
  slug: "flyers",
  description: null,
  updatedAt: "2026-01-01T00:00:00.000Z",
  createdAt: "2026-01-01T00:00:00.000Z",
} as ProductCategory;

const businessCardProduct = {
  id: 11,
  name: "Business Cards 14pt + AQ",
  slug: "business-cards-14pt-aq",
  sinaLiteProductId: "2",
  category: 1,
  basePrice: 11.75,
  minQuantity: 250,
  maxQuantity: 5000,
  markup: null,
  active: true,
  image: "/images/products/business-cards.webp",
  description: null,
  optionGroups: [
    {
      group: "size",
      label: "Size",
      values: [
        { optionId: 542, value: "3.5 x 1.75" },
        { optionId: 4, value: "3.5 x 2" },
      ],
    },
    {
      group: "Stock",
      label: "Sides",
      values: [
        { optionId: 7, value: "14PT Printed 2 Sides (4/4)" },
        { optionId: 8, value: "14PT Printed 1 Side (4/0)" },
      ],
    },
    {
      group: "qty",
      values: [{ optionId: 9, value: "250" }],
    },
  ],
  updatedAt: "2026-01-01T00:00:00.000Z",
  createdAt: "2026-01-01T00:00:00.000Z",
} as unknown as Product;

const unpricedFlyer = {
  ...businessCardProduct,
  id: 12,
  name: "Flyers 100lb Gloss Text",
  slug: "flyers-100lb-gloss-text",
  category: 2,
  basePrice: null,
  image: "/images/products/flyers.webp",
  optionGroups: [],
} as unknown as Product;

beforeEach(() => {
  vi.mocked(getActiveCategories).mockResolvedValue([
    businessCardsCategory,
    flyersCategory,
  ]);
  vi.mocked(getActiveProducts).mockResolvedValue([
    businessCardProduct,
    unpricedFlyer,
  ]);
  vi.mocked(getActiveProductsByCategory).mockImplementation(
    async (slug: string) =>
      slug === "business-cards" ? [businessCardProduct] : []
  );
  vi.mocked(getPricing).mockResolvedValue(null);
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("category page (rebuild kit v2)", () => {
  it("renders the kit layout with live prices, seeded links, feature band and rail", async () => {
    const element = await Category({
      params: Promise.resolve({ category: "business-cards" }),
    });
    render(element);

    // Breadcrumb.
    const breadcrumb = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(
      within(breadcrumb).getByRole("link", { name: "Home" })
    ).toHaveAttribute("href", "/");
    expect(
      within(breadcrumb).getByRole("link", { name: "Print products" })
    ).toHaveAttribute("href", "/print-products");

    // Hero: kit eyebrow, Toronto H1, description, CTAs, trust line, banner.
    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "Business Cards printed in Toronto",
      })
    ).toBeInTheDocument();
    expect(
      screen.getByText("Make your first impression count")
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Premium business cards printed in Toronto on substantial stocks, with finishes that make every introduction feel considered."
      )
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Explore products/ })
    ).toHaveAttribute("href", "#products");
    expect(
      screen.getByRole("link", { name: "Request a custom quote" })
    ).toHaveAttribute("href", "/contact-us");
    for (const label of [
      "Free file check",
      "Rush options available",
      "Toronto pickup",
    ]) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
    expect(
      screen.getByAltText("Business Cards printed by Gemprint")
    ).toHaveAttribute("src", "/images/category-business-cards.webp");

    // Products: live product name, live fromPrice, kit photo/description,
    // and a config seed mapped to the live option ids.
    const productsSection = screen.getByRole("region", {
      name: "Explore business cards",
    });
    expect(
      within(productsSection).getByRole("heading", {
        level: 3,
        name: "Business Cards 14pt + AQ",
      })
    ).toBeInTheDocument();
    expect(within(productsSection).getByText("From $19")).toBeInTheDocument();
    expect(
      within(productsSection).getByText(
        "Vivid colour with a polished, high-shine coating."
      )
    ).toBeInTheDocument();
    expect(
      within(productsSection).getByText(/Configure and price/)
    ).toBeInTheDocument();

    const cardLink = within(productsSection).getByRole("link", {
      name: /Business Cards 14pt \+ AQ/,
    });
    const href = cardLink.getAttribute("href") ?? "";
    expect(href).toMatch(
      /^\/print-products\/business-cards\/business-cards-14pt-aq\?config=/
    );
    const config = JSON.parse(
      decodeURIComponent(href.split("?config=")[1])
    ) as { options: Record<string, number>; quantity: null };
    expect(config).toEqual({
      options: { size: 4, Stock: 7 },
      quantity: null,
    });
    expect(
      within(cardLink).getByAltText("Business Cards 14pt + AQ")
    ).toHaveAttribute("src", "/images/category-business-cards.webp");

    // Feature band from the kit copy.
    expect(screen.getByText("A card worth keeping")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Pick your stock, finish and format. Every order is checked by a real person, and you approve a digital proof before we print."
      )
    ).toBeInTheDocument();

    // Rail with the kit title and the current category excluded.
    expect(
      screen.getByRole("heading", {
        name: "Explore other print categories",
      })
    ).toBeInTheDocument();
    const railHrefs = screen
      .getAllByRole("link")
      .map((link) => link.getAttribute("href"));
    expect(railHrefs).not.toContain("/print-products/business-cards");
    expect(railHrefs).toContain("/print-products/flyers");
  });

  it("shows 'Price on request' and a plain link when there is no live price or seed", async () => {
    const element = await Category({
      params: Promise.resolve({ category: "flyers" }),
    });
    render(element);

    const productsSection = screen.getByRole("region", {
      name: "Explore flyers",
    });
    expect(
      within(productsSection).getByText("Price on request")
    ).toBeInTheDocument();
    expect(
      within(productsSection).getByRole("link", {
        name: /Flyers 100lb Gloss Text/,
      })
    ).toHaveAttribute("href", "/print-products/flyers/flyers-100lb-gloss-text");
  });

  it("includes the merchant return policy on category product offers", async () => {
    const element = await Category({
      params: Promise.resolve({ category: "business-cards" }),
    });
    render(element);

    const listScript = document.querySelector(
      'script#schema-products[type="application/ld+json"]'
    );
    expect(listScript).toBeTruthy();
    const list = JSON.parse(listScript?.innerHTML ?? "{}") as {
      itemListElement: {
        item: { offers?: Record<string, unknown> };
      }[];
    };
    const offers = list.itemListElement[0]?.item.offers;
    expect(offers).toBeTruthy();
    expect(offers?.hasMerchantReturnPolicy).toEqual({
      "@type": "MerchantReturnPolicy",
      applicableCountry: "CA",
      returnPolicyCategory: "https://schema.org/MerchantReturnNotPermitted",
      merchantReturnLink: "https://gemprint.ca/return-refund-policy",
    });
  });

  it("uses the kit copy for metadata", async () => {
    const metadata = await generateMetadata({
      params: Promise.resolve({ category: "business-cards" }),
    });
    expect(metadata.title).toBe("Business Cards printed in Toronto");
    expect(metadata.description).toBe(
      "Premium business cards printed in Toronto on substantial stocks, with finishes that make every introduction feel considered."
    );
    expect(metadata.alternates?.canonical).toBe(
      "/print-products/business-cards"
    );
  });
});
