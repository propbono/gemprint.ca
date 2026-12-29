import { CategoryNav } from "@/components/rebuild-header/category-nav";
import { QuickQuote } from "@/components/rebuild-hero/quick-quote";
import { ShopByProduct } from "@/components/rebuild-hero/shop-by-product";
import type {
  CatalogCategory,
  CatalogProduct,
  QuickQuoteProduct,
} from "@/lib/catalog";
import { quickQuoteDefaultSelection } from "@/lib/quick-quote";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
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
    fromPrice: 16,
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

function quickQuoteProducts(): QuickQuoteProduct[] {
  return [
    {
      slug: "business-cards-14pt-aq",
      name: "Business Cards 14pt + AQ",
      shortName: "Cards",
      image: "/images/products/business-cards.png",
      categorySlug: "business-cards",
      product: product(1, "Business Cards 14pt + AQ", "business-cards-14pt-aq"),
    },
    {
      slug: "flyers-100lb-gloss-text",
      name: "Flyers 100lb Gloss Text",
      shortName: "Flyers",
      image: "/images/products/flyers.png",
      categorySlug: "flyers",
      product: product(2, "Flyers 100lb Gloss Text", "flyers-100lb-gloss-text"),
    },
    {
      slug: "postcards-14pt-aq",
      name: "Postcards 14PT + AQ",
      shortName: "Postcards",
      image: "/images/products/postcards.png",
      categorySlug: "postcards",
      product: product(3, "Postcards 14PT + AQ", "postcards-14pt-aq"),
    },
    {
      slug: "4mm-coroplast-yard-signs",
      name: "4mm Coroplast (Yard Signs)",
      shortName: "Signs",
      image: "/images/products/lawn-signs.png",
      categorySlug: "real-estate-signs",
      product: product(
        4,
        "4mm Coroplast (Yard Signs)",
        "4mm-coroplast-yard-signs"
      ),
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

  it("shows the four fixed product tabs and preselects the first with no empty state", () => {
    render(<QuickQuote products={quickQuoteProducts()} />);

    for (const tab of ["Cards", "Flyers", "Postcards", "Signs"]) {
      expect(screen.getByRole("button", { name: tab })).toBeInTheDocument();
    }

    // First product tab is pre-selected (aria-pressed) and the widget renders a
    // live order surface, not an empty state.
    expect(screen.getByRole("button", { name: "Cards" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    expect(
      screen.getByRole("link", { name: /Start this order/ })
    ).toBeInTheDocument();
  });

  it("has no product/SKU selector — one fixed product per tab", () => {
    render(<QuickQuote products={quickQuoteProducts()} />);

    // The removed "Paper & finish" selector is gone: no fieldset legend for it
    // and no buttons named after the product (which the old selector rendered).
    expect(screen.queryByText("Paper & finish")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Business Cards 14pt + AQ" })
    ).not.toBeInTheDocument();
  });

  it("exposes every configurable option group, not just size and turnaround", () => {
    render(<QuickQuote products={quickQuoteProducts()} />);

    for (const label of [
      "Size",
      "Sides",
      "Coating",
      "Corners",
      "Bundling",
      "Scoring",
      "Turnaround",
    ]) {
      expect(
        screen.getByText(label, { selector: "label, legend" })
      ).toBeInTheDocument();
    }
  });

  it("switches to another fixed product when its tab is clicked", () => {
    render(<QuickQuote products={quickQuoteProducts()} />);

    fireEvent.click(screen.getByRole("button", { name: "Flyers" }));
    expect(screen.getByRole("button", { name: "Flyers" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    expect(screen.getByRole("button", { name: "Cards" })).toHaveAttribute(
      "aria-pressed",
      "false"
    );
  });

  it("renders quantity as a select and other option groups as pill buttons", () => {
    render(<QuickQuote products={quickQuoteProducts()} />);

    const quantity = screen.getByRole("combobox", { name: "Quantity" });
    expect(quantity).toHaveValue("100");
    fireEvent.change(quantity, { target: { value: "500" } });
    expect(quantity).toHaveValue("500");

    // Size has few values → pill buttons, not a select.
    expect(screen.queryByRole("combobox", { name: "Size" })).toBeNull();
    expect(screen.getByRole("button", { name: '3.5" x 2"' })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
  });

  it("renders option groups in the stored order and quantity last", () => {
    render(<QuickQuote products={quickQuoteProducts()} />);

    const order = screen
      .getAllByText(
        /^(Size|Sides|Coating|Corners|Bundling|Scoring|Turnaround|Quantity)$/,
        {
          selector: "label, legend",
        }
      )
      .map((node) => node.textContent);
    expect(order).toEqual([
      "Size",
      "Sides",
      "Coating",
      "Corners",
      "Bundling",
      "Scoring",
      "Turnaround",
      "Quantity",
    ]);
  });

  it("defaults business cards to the 3.5 x 2 size", () => {
    const products = quickQuoteProducts();
    products[0] = {
      ...products[0],
      product: product(
        1,
        "Business Cards 14pt + AQ",
        "business-cards-14pt-aq",
        {
          optionGroups: [
            {
              group: "size",
              label: "Size",
              values: [
                { optionId: 542, value: '3.5" x 1.75"' },
                { optionId: 4, value: '3.5" x 2"' },
              ],
            },
            { group: "qty", values: [{ optionId: 9, value: "100" }] },
          ],
        }
      ),
    };
    render(<QuickQuote products={products} />);
    expect(screen.getByRole("button", { name: '3.5" x 2"' })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    expect(
      screen.getByRole("button", { name: '3.5" x 1.75"' })
    ).toHaveAttribute("aria-pressed", "false");
  });

  it("uses the rebuild-kit photography even when the product image is null", () => {
    const products = quickQuoteProducts();
    products[0] = {
      ...products[0],
      image: null,
      product: { ...products[0].product, image: null },
    };
    render(<QuickQuote products={products} />);
    const images = Array.from(document.querySelectorAll("img")).map((img) =>
      img.getAttribute("src")
    );
    expect(images).toContain("/images/products/business-cards.webp");
    expect(images).toContain("/images/products/flyers.webp");
    expect(images).toContain("/images/products/postcards.webp");
    expect(images).toContain("/images/products/lawn-signs.webp");
  });

  it("reserves the price/CTA footer height while the quote is loading", () => {
    render(<QuickQuote products={quickQuoteProducts()} />);

    const loadingPrice = screen.getByText("Updating…");
    const priceColumn = loadingPrice.parentElement;
    expect(priceColumn).toHaveClass("min-h-[4.25rem]");
    expect(priceColumn?.querySelector("span.invisible")).toBeInTheDocument();

    const ctaColumn = screen.getByRole("link", {
      name: /Start this order/,
    }).parentElement;
    expect(ctaColumn).toHaveClass("min-h-[4.5rem]");
  });

  it("renders the server-provided initial quote without a client fetch", () => {
    const products = quickQuoteProducts();
    const selection = quickQuoteDefaultSelection(products[0]);
    render(
      <QuickQuote
        products={products}
        initialQuote={{
          productId: products[0].product.id,
          quantity: selection.quantity ?? 0,
          optionKey: selection.optionIds.join(","),
          price: 42,
        }}
      />
    );

    expect(screen.getByText("$42.00")).toBeInTheDocument();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("includes the server-provided default price in the initial HTML", () => {
    const products = quickQuoteProducts();
    const selection = quickQuoteDefaultSelection(products[0]);
    const html = renderToStaticMarkup(
      <QuickQuote
        products={products}
        initialQuote={{
          productId: products[0].product.id,
          quantity: selection.quantity ?? 0,
          optionKey: selection.optionIds.join(","),
          price: 42,
        }}
      />
    );
    expect(html).toContain("$42.00");
    expect(html).not.toContain("Updating…");
  });

  it("ignores a null server price and falls back to the client quote fetch", async () => {
    const products = quickQuoteProducts();
    const selection = quickQuoteDefaultSelection(products[0]);
    render(
      <QuickQuote
        products={products}
        initialQuote={{
          productId: products[0].product.id,
          quantity: selection.quantity ?? 0,
          optionKey: selection.optionIds.join(","),
          price: null,
        }}
      />
    );

    expect(await screen.findByText("$49.50")).toBeInTheDocument();
    expect(globalThis.fetch).toHaveBeenCalled();
  });

  it("preloads the desktop-only hero photo behind a media query and keeps the img lazy", () => {
    render(<QuickQuote products={quickQuoteProducts()} />);

    const preload = document.querySelector('link[rel="preload"][as="image"]');
    expect(preload).toHaveAttribute("media", "(min-width: 768px)");
    expect(preload?.getAttribute("imagesrcset")).toContain(
      "/images/products/business-cards-800.webp 800w"
    );
    expect(preload).toHaveAttribute(
      "imagesizes",
      "(min-width: 1024px) 240px, 340px"
    );

    const hero = screen.getByAltText(
      "Business Cards 14pt + AQ printed by Gemprint"
    );
    expect(hero).toHaveAttribute("sizes", "(min-width: 1024px) 240px, 340px");
    expect(hero).toHaveAttribute("loading", "lazy");
    expect(hero).not.toHaveAttribute("fetchpriority");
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

describe("CategoryNav mega menu and category dropdowns", () => {
  const headerCategories = catalogCategories().map((category) => ({
    slug: category.slug,
    name: category.name,
    description: category.description,
    image: category.image,
    fromPrice: category.fromPrice,
    blurb: category.blurb,
    featured: category.featured,
    products: category.products.map((product) => ({
      slug: product.slug,
      name: product.name,
      description: product.description,
      image: product.image ?? category.image,
      fromPrice: product.fromPrice ?? null,
    })),
  }));

  it("closes the mega menu when hovering a category and opens its dropdown", () => {
    render(<CategoryNav categories={headerCategories} />);

    fireEvent.mouseEnter(screen.getByRole("button", { name: /All products/ }));
    expect(screen.getByText("More products")).toBeInTheDocument();

    fireEvent.mouseEnter(screen.getByRole("link", { name: "Business Cards" }));
    expect(screen.queryByText("More products")).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /AQ Business Cards/ })
    ).toBeInTheDocument();
  });

  it("closes the mega menu when a link inside it is clicked", () => {
    render(<CategoryNav categories={headerCategories} />);

    fireEvent.mouseEnter(screen.getByRole("button", { name: /All products/ }));
    expect(screen.getByText("More products")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("link", { name: "View all products" }));
    expect(screen.queryByText("More products")).not.toBeInTheDocument();
  });

  it("opens a category dropdown on hover with product links and aria state", () => {
    render(<CategoryNav categories={headerCategories} />);

    const trigger = screen.getByRole("link", { name: "Business Cards" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(trigger).toHaveAttribute("aria-haspopup", "true");
    expect(trigger).toHaveAttribute(
      "aria-controls",
      "header-category-panel-business-cards"
    );
    expect(trigger).toHaveAttribute("href", "/print-products/business-cards");
    expect(
      screen.queryByRole("list", { name: "Business Cards products" })
    ).not.toBeInTheDocument();

    fireEvent.mouseEnter(trigger);

    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(
      screen.getByRole("list", { name: "Business Cards products" })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /AQ Business Cards/ })
    ).toHaveAttribute(
      "href",
      "/print-products/business-cards/aq-business-cards"
    );
    expect(screen.getByText("Matte, gloss UV & laminated")).toBeInTheDocument();
    expect(
      document.querySelector(
        'img[src="/images/products/aq-business-cards.png"]'
      )
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Browse all business cards/ })
    ).toHaveAttribute("href", "/print-products/business-cards");
  });

  it("renders a chevron button that toggles the category dropdown", () => {
    render(<CategoryNav categories={headerCategories} />);

    const chevron = screen.getByRole("button", {
      name: "Show Business Cards products",
    });
    expect(chevron).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(chevron);
    expect(chevron).toHaveAttribute("aria-expanded", "true");
    expect(
      screen.getByRole("list", { name: "Business Cards products" })
    ).toBeInTheDocument();

    fireEvent.click(chevron);
    expect(chevron).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.queryByRole("list", { name: "Business Cards products" })
    ).not.toBeInTheDocument();
  });

  it("switches the open dropdown when hovering another category", () => {
    render(<CategoryNav categories={headerCategories} />);

    fireEvent.mouseEnter(screen.getByRole("link", { name: "Business Cards" }));
    expect(
      screen.getByRole("link", { name: /AQ Business Cards/ })
    ).toBeInTheDocument();

    fireEvent.mouseEnter(screen.getByRole("link", { name: "Flyers" }));
    expect(
      screen.queryByRole("link", { name: /AQ Business Cards/ })
    ).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /AQ Flyers/ })).toBeInTheDocument();
  });

  it("opens a category dropdown on keyboard focus and closes on Escape", () => {
    render(<CategoryNav categories={headerCategories} />);

    const trigger = screen.getByRole("link", { name: "Business Cards" });
    fireEvent.focus(trigger);
    expect(
      screen.getByRole("list", { name: "Business Cards products" })
    ).toBeInTheDocument();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(
      screen.queryByRole("list", { name: "Business Cards products" })
    ).not.toBeInTheDocument();
  });

  it("closes an open category dropdown on click outside and after mouse leave", () => {
    vi.useFakeTimers();
    try {
      const { container } = render(
        <CategoryNav categories={headerCategories} />
      );
      const trigger = screen.getByRole("link", { name: "Business Cards" });

      fireEvent.mouseEnter(trigger);
      expect(
        screen.getByRole("list", { name: "Business Cards products" })
      ).toBeInTheDocument();
      fireEvent.mouseLeave(container.firstElementChild as HTMLElement);
      act(() => {
        vi.advanceTimersByTime(200);
      });
      expect(
        screen.queryByRole("list", { name: "Business Cards products" })
      ).not.toBeInTheDocument();

      fireEvent.mouseEnter(trigger);
      expect(
        screen.getByRole("list", { name: "Business Cards products" })
      ).toBeInTheDocument();
      fireEvent.mouseDown(document.body);
      expect(
        screen.queryByRole("list", { name: "Business Cards products" })
      ).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("closes a category dropdown when a product link inside it is clicked", () => {
    render(<CategoryNav categories={headerCategories} />);

    fireEvent.mouseEnter(screen.getByRole("link", { name: "Business Cards" }));
    fireEvent.click(screen.getByRole("link", { name: /AQ Business Cards/ }));
    expect(
      screen.queryByRole("list", { name: "Business Cards products" })
    ).not.toBeInTheDocument();
  });
});
