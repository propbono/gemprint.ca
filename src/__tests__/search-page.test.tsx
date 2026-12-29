import SearchPage, { generateMetadata } from "@/app/(public)/search/page";
import { SearchResultsView } from "@/components/search/search-results-view";
import type { CatalogCategory, CatalogProduct } from "@/lib/catalog";
import { searchCatalog, toSearchIndex } from "@/lib/search";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getStorefrontCatalog: vi.fn(),
  push: vi.fn(),
}));

vi.mock("@/lib/storefront-catalog", () => ({
  getStorefrontCatalog: mocks.getStorefrontCatalog,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push }),
  useSearchParams: () => new URLSearchParams(),
}));

function product(
  id: number,
  categoryId: number,
  slug: string,
  name: string,
  fromPrice: number
): CatalogProduct {
  return {
    id,
    name,
    slug,
    sinaLiteProductId: String(id),
    basePrice: fromPrice,
    minQuantity: 250,
    maxQuantity: 5000,
    markup: null,
    optionGroups: [],
    image: `/images/products/${slug}.webp`,
    description: null,
    fromPrice,
  };
}

const CATALOG: CatalogCategory[] = [
  {
    id: 1,
    name: "Business Cards",
    slug: "business-cards",
    description: null,
    image: "/images/categories/business-cards.webp",
    blurb: "Matte, gloss UV & laminated",
    fromPrice: 19,
    featured: true,
    products: [
      product(11, 1, "business-cards-16pt-aq", "Business Cards 16pt + AQ", 49),
      product(12, 1, "business-cards-16pt-uv", "Business Cards 16pt + UV", 59),
      product(13, 1, "business-cards-14pt-aq", "Business Cards 14pt + AQ", 39),
    ],
  },
  {
    id: 2,
    name: "Flyers",
    slug: "flyers",
    description: null,
    image: "/images/categories/flyers.webp",
    blurb: "Full colour, single or double sided",
    fromPrice: 29,
    featured: true,
    products: [
      product(21, 2, "flyers-100lb-gloss-text", "Flyers 100lb Gloss Text", 29),
      product(22, 2, "flyers-100lb-matte", "Flyers 100lb + Matte Finish", 39),
    ],
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getStorefrontCatalog.mockResolvedValue(CATALOG);
});

async function renderSearchPage(params: {
  q?: string | string[];
}): Promise<void> {
  const element = await SearchPage({
    searchParams: Promise.resolve(params),
  });
  // The page streams a shell first and the result index fills in after the
  // catalogue read resolves; await the Suspense update before asserting.
  await act(async () => {
    render(element);
  });
  await screen.findByRole("status");
}

describe("/search metadata", () => {
  it("echoes the query in the title and is noindex, follow with canonical /search", async () => {
    const metadata = await generateMetadata({
      searchParams: Promise.resolve({ q: "business cards" }),
    });
    expect(metadata.title).toEqual({
      absolute: "Search results for “business cards” | Gemprint Toronto",
    });
    expect(metadata.robots).toEqual({ index: false, follow: true });
    expect(metadata.alternates?.canonical).toBe("/search");
  });

  it("truncates long queries in the title at 60 chars plus an ellipsis", async () => {
    const long = "b".repeat(500);
    const metadata = await generateMetadata({
      searchParams: Promise.resolve({ q: long }),
    });
    expect(metadata.title).toEqual({
      absolute: `Search results for “${"b".repeat(60)}…” | Gemprint Toronto`,
    });
  });

  it("takes the first value of a repeated q param without throwing", async () => {
    const metadata = await generateMetadata({
      searchParams: Promise.resolve({ q: ["flyers", "cards"] }),
    });
    expect(metadata.title).toEqual({
      absolute: "Search results for “flyers” | Gemprint Toronto",
    });
  });

  it("uses a plain title for an empty query and stays noindex", async () => {
    const metadata = await generateMetadata({
      searchParams: Promise.resolve({}),
    });
    expect(metadata.title).toEqual({
      absolute: "Search | Gemprint Toronto",
    });
    expect(metadata.robots).toEqual({ index: false, follow: true });
    expect(metadata.alternates?.canonical).toBe("/search");
  });
});

describe("/search results page", () => {
  it("streams the page shell before the catalogue read resolves", async () => {
    let resolveCatalog: (value: CatalogCategory[]) => void = () => {};
    mocks.getStorefrontCatalog.mockReturnValue(
      new Promise<CatalogCategory[]>((resolve) => {
        resolveCatalog = resolve;
      })
    );

    const element = await SearchPage({
      searchParams: Promise.resolve({ q: "flyers" }),
    });
    await act(async () => {
      render(element);
    });

    expect(
      screen.getByRole("heading", {
        level: 1,
        name: /^Search results for “flyers”$/,
      })
    ).toBeInTheDocument();
    expect(screen.getByText("Searching…")).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    await act(async () => {
      resolveCatalog(CATALOG);
    });
    expect(await screen.findByRole("status")).toHaveTextContent(/for “flyers”/);
  });

  it("shows the query echo, count, product cards and category cards with no hero", async () => {
    await renderSearchPage({ q: "business cards" });

    expect(
      screen.getByRole("heading", {
        level: 1,
        name: /^Search results for “business cards”$/,
      })
    ).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(
      "4 results for “business cards” — 3 products, 1 category"
    );
    expect(
      screen.queryByText("Print that moves your next idea forward.")
    ).not.toBeInTheDocument();

    // Product cards link straight to the product page, with category + price.
    const productLink = screen.getByRole("link", {
      name: /Business Cards 16pt \+ AQ/,
    });
    expect(productLink).toHaveAttribute(
      "href",
      "/print-products/business-cards/business-cards-16pt-aq"
    );
    expect(productLink).toHaveTextContent("Business Cards");
    expect(productLink).toHaveTextContent("from $49");
    expect(
      screen.getByRole("link", { name: /Business Cards 16pt \+ UV/ })
    ).toHaveAttribute(
      "href",
      "/print-products/business-cards/business-cards-16pt-uv"
    );

    // Category card.
    const categoryLink = screen.getByRole("link", {
      name: /View business cards/,
    });
    expect(categoryLink).toHaveAttribute(
      "href",
      "/print-products/business-cards"
    );
  });

  it("prefills, autofocuses (fine pointer) and bounds the search field", async () => {
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query === "(pointer: fine)",
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    })) as typeof window.matchMedia;
    try {
      await renderSearchPage({ q: "flyers 100lb" });
      const input = screen.getByRole("combobox", {
        name: "Search products",
      }) as HTMLInputElement;
      expect(input.value).toBe("flyers 100lb");
      expect(document.activeElement).toBe(input);
    } finally {
      window.matchMedia = originalMatchMedia;
    }
    const input = screen.getByRole("combobox", {
      name: "Search products",
    }) as HTMLInputElement;
    expect(input.value).toBe("flyers 100lb");
    expect(input).toHaveAttribute("maxlength", "100");
    expect(input.closest("form")).toHaveAttribute("action", "/search");

    const productLinks = screen.getAllByRole("link", {
      name: /Flyers 100lb/,
    });
    expect(productLinks.map((link) => link.getAttribute("href"))).toEqual([
      "/print-products/flyers/flyers-100lb-gloss-text",
      "/print-products/flyers/flyers-100lb-matte",
    ]);
    expect(
      screen.getByText(/No categories match this search/)
    ).toBeInTheDocument();
  });

  it("filters with the All · Products · Categories tabs", async () => {
    await renderSearchPage({ q: "business cards" });

    const tabs = screen.getByRole("group", { name: "Filter results" });
    const allTab = within(tabs).getByRole("button", { name: /^All/ });
    const productsTab = within(tabs).getByRole("button", { name: /^Products/ });
    const categoriesTab = within(tabs).getByRole("button", {
      name: /^Categories/,
    });
    expect(allTab).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(categoriesTab);
    expect(categoriesTab).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.queryByRole("region", { name: "Products" })
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: "Categories" })
    ).toBeInTheDocument();

    fireEvent.click(productsTab);
    expect(
      screen.getByRole("region", { name: "Products" })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("region", { name: "Categories" })
    ).not.toBeInTheDocument();
  });

  it("resets the filter tab when the query changes on the same route", () => {
    const index = toSearchIndex(CATALOG);
    const viewFor = (query: string) => (
      <SearchResultsView
        query={query}
        index={index}
        results={searchCatalog(index, query)}
      />
    );
    const { rerender } = render(viewFor("flyers"));

    fireEvent.click(screen.getByRole("button", { name: /^Categories/ }));
    expect(screen.getByRole("button", { name: /^Categories/ })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    expect(
      screen.queryByRole("region", { name: "Products" })
    ).not.toBeInTheDocument();

    rerender(viewFor("16pt"));

    expect(screen.getByRole("button", { name: /^All/ })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    expect(
      screen.getByRole("region", { name: "Products" })
    ).toBeInTheDocument();
  });

  it("only the first result image is eager/high priority; the rest stay lazy", async () => {
    await renderSearchPage({ q: "business cards" });

    const productLinks = screen.getAllByRole("link", {
      name: /Business Cards (16pt|14pt)/,
    });
    expect(productLinks.length).toBeGreaterThanOrEqual(3);
    const imgs = productLinks.map((link) => link.querySelector("img"));
    expect(imgs[0]).toHaveAttribute("fetchpriority", "high");
    expect(imgs[0]).not.toHaveAttribute("loading", "lazy");
    expect(imgs[0]?.getAttribute("sizes")).toContain("240px");
    expect(imgs[0]?.getAttribute("srcset")).toContain("-600.webp 600w");
    expect(imgs[1]).toHaveAttribute("loading", "lazy");
    expect(imgs[1]).not.toHaveAttribute("fetchpriority");
    expect(imgs[2]).toHaveAttribute("loading", "lazy");
    expect(imgs[2]).not.toHaveAttribute("fetchpriority");
  });

  it("lazy-loads result images below the first row", async () => {
    mocks.getStorefrontCatalog.mockResolvedValue([
      {
        ...CATALOG[1],
        products: [
          ...CATALOG[1].products,
          product(23, 2, "flyers-80lb-gloss", "Flyers 80lb Gloss", 25),
          product(24, 2, "flyers-100lb-silk", "Flyers 100lb Silk", 45),
        ],
      },
    ]);
    await renderSearchPage({ q: "flyers" });

    const productLinks = screen.getAllByRole("link", {
      name: /Flyers (100lb|80lb)/,
    });
    expect(productLinks).toHaveLength(4);
    const imgs = productLinks.map((link) => link.querySelector("img"));
    expect(imgs[0]).toHaveAttribute("fetchpriority", "high");
    expect(imgs[0]).not.toHaveAttribute("loading", "lazy");
    expect(imgs[2]).toHaveAttribute("loading", "lazy");
    expect(imgs[3]).toHaveAttribute("loading", "lazy");
    expect(imgs[3]).not.toHaveAttribute("fetchpriority");
  });

  it("gives the first category card high priority only when no products match", async () => {
    await renderSearchPage({ q: "gloss" });
    // Products match "gloss" (Flyers 100lb Gloss Text), so the category card
    // below them must not add a second high-priority image preload.
    const categoryLink = screen.getByRole("link", {
      name: /View business cards/,
    });
    expect(categoryLink.querySelector("img")).not.toHaveAttribute(
      "fetchpriority"
    );
    expect(categoryLink.querySelector("img")).toHaveAttribute(
      "loading",
      "lazy"
    );
    cleanup();

    cleanup();

    await renderSearchPage({ q: "double sided" });
    // No product hits for "double sided" — only the Flyers category blurb
    // matches, so the first category card is the LCP and gets high priority.
    const onlyCategory = screen.getByRole("link", { name: /View flyers/ });
    expect(onlyCategory.querySelector("img")).toHaveAttribute(
      "fetchpriority",
      "high"
    );
    expect(onlyCategory.querySelector("img")).not.toHaveAttribute(
      "loading",
      "lazy"
    );
  });

  it("shows an inline hint when a section has no matches", async () => {
    await renderSearchPage({ q: "16pt" });
    expect(
      screen.getByRole("region", { name: "Products" })
    ).toBeInTheDocument();
    expect(
      screen.getByText(/No categories match this search/)
    ).toBeInTheDocument();
  });

  it("pluralises the live result count correctly (0 and 2 categories)", async () => {
    await renderSearchPage({ q: "16pt" });
    expect(screen.getByRole("status")).toHaveTextContent(
      "2 results for “16pt” — 2 products, 0 categories"
    );
    cleanup();

    mocks.getStorefrontCatalog.mockResolvedValue([
      ...CATALOG,
      {
        ...CATALOG[1],
        id: 3,
        name: "Flyers Bulk",
        slug: "flyers-bulk",
        products: [],
      },
    ]);
    await renderSearchPage({ q: "flyers" });
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("2 categories");
    expect(status.textContent).not.toContain("categorys");
  });

  it("shows an empty state with every category and a browse-all link", async () => {
    await renderSearchPage({ q: "zzzz" });

    expect(screen.getByRole("status")).toHaveTextContent(
      "No results for “zzzz”."
    );
    expect(
      screen.getByRole("heading", { name: "No products match “zzzz”" })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Business Cards" })
    ).toHaveAttribute("href", "/print-products/business-cards");
    expect(screen.getByRole("link", { name: "Flyers" })).toHaveAttribute(
      "href",
      "/print-products/flyers"
    );
    expect(
      screen.getByRole("link", { name: /Browse all products/ })
    ).toHaveAttribute("href", "/print-products");
  });

  it("shows the initial prompt, suggestions and browse-all when no query is given", async () => {
    await renderSearchPage({});

    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "Search Gemprint products",
      })
    ).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Type a product, format or finish to search the catalogue."
    );
    expect(
      screen.getByRole("heading", { name: "Start typing to search" })
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Flyers" })).toHaveAttribute(
      "href",
      "/print-products/flyers"
    );
  });

  it("truncates a long query in the heading and caps the title and prefilled field", async () => {
    const long = `flyers ${"x".repeat(500)}`;
    const capped = long.slice(0, 100);
    await renderSearchPage({ q: long });

    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading).toHaveTextContent(
      `Search results for “flyers ${"x".repeat(53)}…”`
    );
    expect(heading).not.toHaveTextContent(long);
    const echo = heading.querySelector("[title]");
    expect(echo).toHaveAttribute("title", capped);
    expect(echo).toHaveTextContent(`flyers ${"x".repeat(53)}…`);
    const input = screen.getByRole("combobox", {
      name: "Search products",
    }) as HTMLInputElement;
    expect(input.value).toBe(capped);
    expect(input.value).toHaveLength(100);
  });

  it("uses the first value of a repeated q param without a 500", async () => {
    await renderSearchPage({ q: ["flyers", "cards"] });

    expect(
      screen.getByRole("heading", {
        level: 1,
        name: /^Search results for “flyers”$/,
      })
    ).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(/for “flyers”/);
  });
});
