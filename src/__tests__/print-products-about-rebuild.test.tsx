import About, {
  generateMetadata as generateAboutMetadata,
} from "@/app/(public)/about/page";
import PrintProducts, {
  generateMetadata as generatePrintProductsMetadata,
} from "@/app/(public)/print-products/page";
import {
  getActiveCategories,
  getActiveProducts,
  getActiveProductsByCategory,
  getPricing,
} from "@/lib/payload-data";
import type { Product, ProductCategory } from "@/payload-types";
import { render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/images/about.webp", () => ({
  default: {
    src: "/images/about.webp",
    width: 2560,
    height: 1707,
    blurDataURL: "data:image/webp;base64,",
  },
}));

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
  optionGroups: [],
  updatedAt: "2026-01-01T00:00:00.000Z",
  createdAt: "2026-01-01T00:00:00.000Z",
} as unknown as Product;

const secondBusinessCardProduct = {
  ...businessCardProduct,
  id: 13,
  name: "Business Cards 18pt Matte",
  slug: "business-cards-18pt-matte",
} as unknown as Product;

const flyerProduct = {
  ...businessCardProduct,
  id: 12,
  name: "Flyers 100lb Gloss Text",
  slug: "flyers-100lb-gloss-text",
  category: 2,
  basePrice: 20,
} as unknown as Product;

beforeEach(() => {
  process.env.STOREFRONT_ENABLED = "true";
  vi.mocked(getActiveCategories).mockResolvedValue([
    businessCardsCategory,
    flyersCategory,
  ]);
  vi.mocked(getActiveProducts).mockResolvedValue([
    businessCardProduct,
    secondBusinessCardProduct,
    flyerProduct,
  ]);
  vi.mocked(getActiveProductsByCategory).mockResolvedValue([]);
  vi.mocked(getPricing).mockResolvedValue(null);
});

afterEach(() => {
  process.env.STOREFRONT_ENABLED = undefined;
  vi.clearAllMocks();
});

describe("print products index (rebuild kit v3, storefront enabled)", () => {
  it("renders the kit hero, featured category card, category grid and help band", async () => {
    const element = await PrintProducts({
      searchParams: Promise.resolve({}),
    });
    render(element);

    // Hero copy, CTAs and trust line.
    expect(
      screen.getByText("Printed in Toronto · shipped across Canada & the US")
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "Print that moves your next idea forward.",
      })
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Find the right format for your business, event or big idea. Explore popular print, compare options and get a clear price before you order."
      )
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Browse all products/ })
    ).toHaveAttribute("href", "#browse-categories");
    expect(screen.getByRole("link", { name: "Meet Gemprint" })).toHaveAttribute(
      "href",
      "/about"
    );
    expect(screen.getByText("Free artwork check")).toBeInTheDocument();
    expect(screen.getByText("Free Toronto pickup")).toBeInTheDocument();

    // Featured category card: first live category, real format count and
    // live fromPrice, linking to the category page.
    expect(screen.getByText("Start with a favourite")).toBeInTheDocument();
    expect(screen.getByText("2 formats · from $19")).toBeInTheDocument();
    const featuredImage = screen.getByAltText(
      "Business Cards printed by Gemprint"
    );
    expect(featuredImage).toHaveAttribute(
      "src",
      "/images/categories/category-business-cards.webp"
    );

    // Category grid: "Popular" only on the first card, live format counts.
    const categoriesSection = screen.getByRole("region", {
      name: "Explore print products",
    });
    expect(within(categoriesSection).getAllByText("Popular")).toHaveLength(1);
    const cardLinks = within(categoriesSection)
      .getAllByRole("link")
      .map((link) => link.getAttribute("href"));
    expect(cardLinks).toEqual([
      "/print-products/business-cards",
      "/print-products/flyers",
    ]);
    expect(
      within(categoriesSection).getByRole("heading", {
        level: 3,
        name: "Business Cards",
      })
    ).toBeInTheDocument();
    expect(
      within(categoriesSection).getByText("2 formats to explore")
    ).toBeInTheDocument();
    expect(
      within(categoriesSection).getByText("1 format to explore")
    ).toBeInTheDocument();
    expect(
      within(categoriesSection).getByText(/View business cards/)
    ).toBeInTheDocument();
    expect(
      within(categoriesSection).getByAltText("Flyers print examples")
    ).toHaveAttribute("src", "/images/categories/category-flyers.webp");

    // Help band.
    expect(
      screen.getByRole("heading", { name: "A little help choosing?" })
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /How we work/ })).toHaveAttribute(
      "href",
      "/about"
    );
    expect(
      screen.getByRole("link", { name: "Request a quote" })
    ).toHaveAttribute("href", "/contact-us");

    // JSON-LD breadcrumb + category list.
    expect(
      document.querySelector(
        'script#schema-breadcrumb[type="application/ld+json"]'
      )
    ).toBeTruthy();
    const listScript = document.querySelector(
      'script#schema-categories[type="application/ld+json"]'
    );
    expect(JSON.parse(listScript?.innerHTML ?? "{}")).toMatchObject({
      "@type": "ItemList",
      itemListElement: [
        {
          position: 1,
          item: {
            name: "Business Cards",
            url: expect.stringContaining("/print-products/business-cards"),
          },
        },
        { position: 2, item: { name: "Flyers" } },
      ],
    });
  });

  it("filters the category grid from the header search query", async () => {
    const element = await PrintProducts({
      searchParams: Promise.resolve({ q: "flyer" }),
    });
    render(element);

    const categoriesSection = screen.getByRole("region", {
      name: "Explore print products",
    });
    expect(
      within(categoriesSection).queryByRole("heading", {
        level: 3,
        name: "Business Cards",
      })
    ).not.toBeInTheDocument();
    expect(
      within(categoriesSection).getByRole("heading", {
        level: 3,
        name: "Flyers",
      })
    ).toBeInTheDocument();
    expect(
      within(categoriesSection).getByText(/Showing results for/)
    ).toBeInTheDocument();
    expect(
      within(categoriesSection).getByRole("link", { name: /clear search/ })
    ).toHaveAttribute("href", "/print-products");
  });

  it("shows the empty state when no category matches the query", async () => {
    const element = await PrintProducts({
      searchParams: Promise.resolve({ q: "zzzz" }),
    });
    render(element);

    const categoriesSection = screen.getByRole("region", {
      name: "Explore print products",
    });
    expect(
      within(categoriesSection).getByText(/No products match/)
    ).toBeInTheDocument();
    expect(
      within(categoriesSection).getByRole("link", {
        name: "Browse all products",
      })
    ).toHaveAttribute("href", "/print-products");
  });

  it("uses the kit metadata while storefront is enabled", async () => {
    const metadata = await generatePrintProductsMetadata();
    expect(metadata.title).toEqual({
      absolute: "Print products | Gemprint Toronto",
    });
    expect(metadata.description).toBe(
      "Browse business cards, flyers, postcards, brochures, banners and real estate signs from Gemprint Toronto. Compare formats and configure a print order."
    );
    expect(metadata.alternates?.canonical).toBe("/print-products");
  });
});

describe("about page (rebuild kit v3, storefront enabled)", () => {
  it("renders the kit hero collage, approach band, values, testimonials and CTA", () => {
    render(<About />);

    expect(screen.getByText("A Toronto print shop")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "Good print starts with getting the details right.",
      })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Explore print products/ })
    ).toHaveAttribute("href", "/print-products");
    expect(
      screen.getByRole("link", { name: "Talk to our team" })
    ).toHaveAttribute("href", "/contact-us");
    expect(screen.getByText("Artwork checked by a person")).toBeInTheDocument();
    expect(screen.getByText("Local Toronto pickup")).toBeInTheDocument();

    // Collage: kit product photos (webp variants in the repo).
    expect(
      screen.getByAltText(
        "Printed business cards arranged to show their front and back designs"
      )
    ).toHaveAttribute("src", "/images/products/business-cards-flatlay.webp");
    expect(
      screen.getByAltText("Close-up detail of a thick, finished business card")
    ).toHaveAttribute("src", "/images/products/business-cards-detail.webp");
    expect(screen.getByText("From file to finished print")).toBeInTheDocument();
    expect(screen.getByText("Thoughtful at every step.")).toBeInTheDocument();

    // Approach band.
    expect(screen.getByText("The Gemprint approach")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", {
        name: "Helpful people. Clear choices. Print made with care.",
      })
    ).toBeInTheDocument();

    // Core values (kit copy).
    const values = screen.getByRole("region", {
      name: "Our Core Values.",
    });
    for (const title of [
      "Excellence",
      "Collaboration",
      "Innovation",
      "Sustainability",
    ]) {
      expect(
        within(values).getByRole("heading", { level: 3, name: title })
      ).toBeInTheDocument();
    }

    // Testimonials: our real constants, mapped onto the kit cards.
    const testimonials = screen.getByRole("region", {
      name: "Customer Testimonials",
    });
    expect(
      within(testimonials).getByText(/Amazing friendly service/)
    ).toBeInTheDocument();
    expect(
      within(testimonials).getByText("— Michel Alsamad, CEO, IT Engine")
    ).toBeInTheDocument();
    expect(
      within(testimonials).getByText("— Matis Coffee")
    ).toBeInTheDocument();

    // Dark CTA band.
    expect(
      screen.getByRole("heading", {
        name: "Let’s make something worth keeping.",
      })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Browse print products/ })
    ).toHaveAttribute("href", "/print-products");
  });

  it("uses the kit metadata while storefront is enabled", async () => {
    const metadata = await generateAboutMetadata();
    expect(metadata.title).toEqual({
      absolute: "About Gemprint | Toronto Printing with Care",
    });
    expect(metadata.description).toBe(
      "Learn about Gemprint, a Toronto print shop helping people and businesses create thoughtful print with clear choices, artwork checks and local pickup."
    );
    expect(metadata.alternates?.canonical).toBe("/about");
  });
});

describe("storefront flag off keeps the legacy pages", () => {
  beforeEach(() => {
    process.env.STOREFRONT_ENABLED = undefined;
  });

  it("keeps the legacy print products index", async () => {
    const element = await PrintProducts({
      searchParams: Promise.resolve({}),
    });
    render(element);

    expect(
      screen.getByRole("heading", { name: "Print Products in Toronto" })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", {
        name: "Print that moves your next idea forward.",
      })
    ).not.toBeInTheDocument();
    expect(getActiveCategories).not.toHaveBeenCalled();
  });

  it("keeps the legacy about page", async () => {
    render(<About />);

    expect(
      screen.getByRole("heading", { name: "Experts in Print" })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", {
        name: "Good print starts with getting the details right.",
      })
    ).not.toBeInTheDocument();
  });

  it("keeps the legacy metadata", async () => {
    const printProducts = await generatePrintProductsMetadata();
    expect(printProducts.title).toBe("Print Products in Toronto");
    const about = await generateAboutMetadata();
    expect(about.title).toBe("About Our Toronto Print Shop");
  });
});
