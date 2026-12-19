import { CategoryNav } from "@/components/rebuild-header/category-nav";
import { ShopByProduct } from "@/components/rebuild-hero/shop-by-product";
import { QuickQuote } from "@/components/rebuild-hero/quick-quote";
import type {
  CatalogCategory,
  CatalogProduct,
  QuickQuoteCategory,
} from "@/lib/catalog";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

function product(
  id: number,
  name: string,
  slug: string,
  overrides: Partial<CatalogProduct> = {}
): CatalogProduct {
  return {
    id,
    name,
    slug,
    sinaLiteProductId: `sku-${id}`,
    basePrice: 10,
    minQuantity: 100,
    maxQuantity: 1000,
    markup: null,
    image: `/images/products/${slug}.png`,
    description: null,
    optionGroups: [
      {
        group: "size",
        label: "Size",
        values: [
          { optionId: 4, value: '3.5" x 2"' },
          { optionId: 542, value: '3.5" x 1.75"' },
        ],
      },
      {
        group: "qty",
        values: [
          { optionId: 9, value: "100" },
          { optionId: 12, value: "250" },
          { optionId: 15, value: "500" },
        ],
      },
      {
        group: "Stock",
        label: "Sides",
        values: [{ optionId: 30, value: "Double sided" }],
      },
      {
        group: "Coating",
        label: "Coating",
        values: [{ optionId: 40, value: "Gloss UV" }],
      },
      {
        group: "Round Corners",
        label: "Corners",
        values: [{ optionId: 50, value: "Rounded" }],
      },
      {
        group: "Bundling",
        label: "Bundling",
        values: [{ optionId: 60, value: "Shrink wrap" }],
      },
      {
        group: "Scoring",
        label: "Scoring",
        values: [{ optionId: 70, value: "No scoring" }],
      },
      {
        group: "Turnaround",
        label: "Turnaround",
        values: [{ optionId: 80, value: "Standard" }],
      },
    ],
    ...overrides,
  };
}

function quickQuoteCategories(): QuickQuoteCategory[] {
  return [
    {
      slug: "business-cards",
      name: "Business Cards",
      shortName: "Cards",
      image: "/images/products/business-cards.png",
      products: [
        product(1, "AQ Business Cards", "aq-business-cards"),
        product(2, "Silk Business Cards", "silk-business-cards"),
      ],
    },
    {
      slug: "flyers",
      name: "Flyers",
      shortName: "Flyers",
      image: "/images/products/flyers.png",
      products: [product(3, "AQ Flyers", "aq-flyers")],
    },
    {
      slug: "postcards",
      name: "Postcards",
      shortName: "Postcards",
      image: "/images/products/postcards.png",
      products: [product(4, "AQ Postcards", "aq-postcards")],
    },
    {
      slug: "real-estate-signs",
      name: "Real Estate Signs",
      shortName: "Signs",
      image: "/images/products/lawn-signs.png",
      products: [product(5, "Coroplast Signs", "coroplast-signs")],
    },
  ];
}

function catalogCategories(): CatalogCategory[] {
  return [
    {
      id: 1,
      name: "Business Cards",
      slug: "business-cards",
      description: null,
      image: "/images/products/business-cards.png",
      blurb: "Matte, gloss UV & laminated",
      fromPrice: 16,
      featured: true,
      products: [product(1, "AQ Business Cards", "aq-business-cards")],
    },
    {
      id: 2,
      name: "Flyers",
      slug: "flyers",
      description: null,
      image: "/images/products/flyers.png",
      blurb: null,
      fromPrice: 32,
      featured: true,
      products: [product(3, "AQ Flyers", "aq-flyers")],
    },
  ];
}

describe("QuickQuote (instant price widget)", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ price: 49.5 }),
      }))
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows the four category tabs and preselects the first product with no empty state", () => {
    render(<QuickQuote categories={quickQuoteCategories()} />);

    for (const tab of ["Cards", "Flyers", "Postcards", "Signs"]) {
      expect(
        screen.getByRole("button", { name: tab })
      ).toBeInTheDocument();
    }

    // The first product is selected by default (aria-pressed), and the widget
    // renders a real order surface rather than an empty state.
    expect(screen.getByRole("button", { name: "AQ Business Cards" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    expect(screen.getByRole("link", { name: /Start this order/ })).toBeInTheDocument();
  });

  it("replaces the product dropdown with a visible horizontal product selector", () => {
    render(<QuickQuote categories={quickQuoteCategories()} />);

    // The product picker is a visible set of buttons, not a <select> dropdown.
    expect(screen.getByRole("button", { name: "AQ Business Cards" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Silk Business Cards" })).toBeInTheDocument();
    // Product names must not be hidden inside a combobox <option>.
    expect(
      screen.queryByRole("option", { name: "AQ Business Cards" })
    ).not.toBeInTheDocument();
  });

  it("exposes every configurable option group, not just size and turnaround", () => {
    render(<QuickQuote categories={quickQuoteCategories()} />);

    // All option-group labels are rendered for the chosen product.
    for (const label of [
      "Size",
      "Sides",
      "Coating",
      "Corners",
      "Bundling",
      "Scoring",
      "Turnaround",
    ]) {
      expect(screen.getByText(label, { selector: "label" })).toBeInTheDocument();
    }
  });

  it("reselects the first product when switching category tabs", () => {
    render(<QuickQuote categories={quickQuoteCategories()} />);

    fireEvent.click(screen.getByRole("button", { name: "Flyers" }));
    expect(screen.getByRole("button", { name: "AQ Flyers" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
  });
});

describe("ShopByProduct rail", () => {
  it("is relabelled 'Shop by category'", () => {
    render(<ShopByProduct categories={catalogCategories()} />);
    expect(
      screen.getByRole("heading", { name: "Shop by category" })
    ).toBeInTheDocument();
  });
});

describe("CategoryNav mega menu", () => {
  const headerCategories = catalogCategories().map((category) => ({
    slug: category.slug,
    name: category.name,
    image: category.image,
    fromPrice: category.fromPrice,
    blurb: category.blurb,
    featured: category.featured,
  }));

  it("closes the mega menu when hovering another nav item", () => {
    render(<CategoryNav categories={headerCategories} />);

    fireEvent.mouseEnter(screen.getByRole("button", { name: /All products/ }));
    expect(screen.getByText("More products")).toBeInTheDocument();

    fireEvent.mouseEnter(screen.getByRole("link", { name: "Business Cards" }));
    expect(screen.queryByText("More products")).not.toBeInTheDocument();
  });
});
