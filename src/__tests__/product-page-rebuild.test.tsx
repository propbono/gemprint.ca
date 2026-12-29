import ProductPage, {
  generateStaticParams,
} from "@/app/(public)/print-products/[category]/[product]/page";
import { CartProvider } from "@/components/cart/cart-provider";
import {
  getActiveCategories,
  getActiveProductBySlug,
  getActiveProducts,
  getActiveProductsByCategory,
  getPricing,
} from "@/lib/payload-data";
import type { Product } from "@/payload-types";
import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@/lib/payload-data", () => ({
  getActiveProductBySlug: vi.fn(),
  getActiveProductsByCategory: vi.fn(async () => []),
  getActiveCategories: vi.fn(async () => []),
  getActiveProducts: vi.fn(async () => []),
  getPricing: vi.fn(),
  getProductPriceRowsForProducts: vi.fn(async () => new Map()),
}));

const navigation = vi.hoisted(() => ({
  searchParams: new URLSearchParams(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    back: () => {},
    forward: () => {},
    refresh: () => {},
    push: () => {},
    replace: () => {},
    prefetch: () => {},
  }),
  usePathname: () => "/",
  useSearchParams: () => navigation.searchParams,
}));

const product = {
  id: 1,
  name: "Business Cards 14pt + AQ",
  slug: "business-cards-14pt-aq",
  sinaLiteProductId: "2",
  basePrice: 19,
  minQuantity: 250,
  maxQuantity: 5000,
  markup: null,
  shippingSurcharge: 0,
  optionGroups: [
    {
      group: "size",
      label: "Size",
      values: [
        { optionId: 4, value: "3.5 x 2" },
        { optionId: 542, value: "3.5 x 1.75" },
      ],
    },
    {
      group: "Stock",
      label: "Printed Sides",
      values: [{ optionId: 7, value: "Front only" }],
    },
    {
      group: "Turnaround",
      label: "Turnaround",
      values: [{ optionId: 21, value: "2 - 3 Business Days" }],
    },
    {
      group: "qty",
      values: [
        { optionId: 9, value: "250" },
        { optionId: 10, value: "500" },
      ],
    },
  ],
  category: { id: 1, slug: "business-cards", name: "Business Cards" },
  paperFinish: "14pt + AQ",
  image: "/images/products/business-cards.webp",
  description: "Premium 14pt business cards, printed in Toronto.",
} as unknown as Product;

const categories = [
  { id: 1, slug: "business-cards", name: "Business Cards", description: null },
  { id: 2, slug: "flyers", name: "Flyers", description: null },
] as unknown as Awaited<ReturnType<typeof getActiveCategories>>;

beforeEach(() => {
  navigation.searchParams = new URLSearchParams();
  vi.mocked(getActiveProductBySlug).mockResolvedValue(product);
  vi.mocked(getActiveProductsByCategory).mockResolvedValue([]);
  vi.mocked(getActiveCategories).mockResolvedValue(categories);
  vi.mocked(getActiveProducts).mockResolvedValue([product]);
  vi.mocked(getPricing).mockResolvedValue(null);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_input: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { quantities: number[] };
      const tiers = (body.quantities ?? []).map((quantity) => ({
        quantity,
        price: 19,
        onRequest: false,
        currency: "CAD",
      }));
      return { ok: true, json: async () => ({ tiers }) };
    })
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("renders the rebuild product page surfaces and design primitives", async () => {
  const element = await ProductPage({
    params: Promise.resolve({
      category: "business-cards",
      product: "business-cards-14pt-aq",
    }),
  });
  render(<CartProvider>{element}</CartProvider>);

  // Product header + configurator + supporting sections.
  expect(
    screen.getByRole("heading", {
      name: "Business Cards 14pt + AQ — Printing in Toronto",
    })
  ).toBeInTheDocument();
  // Kit v2 header: category eyebrow above the H1.
  expect(
    screen.getByText("Business Cards", { selector: "p" })
  ).toBeInTheDocument();

  // Data-driven steps: one per stored option group, Paper & Finish right
  // after Size, Quantity at its stored position, Artwork last.
  const legends = Array.from(document.querySelectorAll("legend")).map((node) =>
    node.textContent?.replace(/^\d+/, "").trim()
  );
  expect(legends).toEqual([
    "Size",
    "Paper & Finish",
    "Printed Sides",
    "Turnaround",
    "Quantity",
    "Artwork",
  ]);

  // Product details tabs + FAQ accordion.
  expect(screen.getByRole("tab", { name: "Overview" })).toBeInTheDocument();
  expect(
    screen.getByRole("tab", { name: "Specifications" })
  ).toBeInTheDocument();
  expect(screen.getByRole("tab", { name: "File setup" })).toBeInTheDocument();
  expect(screen.getByText("Questions, answered")).toBeInTheDocument();

  // "More print categories" rail lists the other categories only.
  expect(
    screen.getByRole("heading", { name: "More print categories" })
  ).toBeInTheDocument();

  // Ink numbered circles (rebuild design primitive) across the configurator.
  const numbered = screen
    .getAllByText(/^\d+$/, { selector: "span" })
    .filter((node) => node.className.includes("rounded-full"));
  expect(numbered.length).toBeGreaterThanOrEqual(5);

  // The live price resolves and the quantity list shows a Save badge.
  await waitFor(() =>
    expect(screen.getByTestId("configurator-price").textContent).toContain(
      "$19.00"
    )
  );
  expect(screen.getByText(/Save \d+%/)).toBeInTheDocument();

  // Crop-mark corners are present on the gallery main image.
  expect(
    document.querySelectorAll("span[aria-hidden='true'].border-l-2")
  ).toHaveLength(2);
  expect(
    document.querySelectorAll("span[aria-hidden='true'].border-r-2")
  ).toHaveLength(2);
});

it("always shows the rebuild-kit gallery, even when the product image is stale", async () => {
  vi.mocked(getActiveProductBySlug).mockResolvedValue({
    ...product,
    image: "/images/business-cards/old-photo.webp",
  } as unknown as Product);

  const element = await ProductPage({
    params: Promise.resolve({
      category: "business-cards",
      product: "business-cards-14pt-aq",
    }),
  });
  render(<CartProvider>{element}</CartProvider>);

  const mainImage = document.querySelector("img[fetchpriority='high']");
  expect(mainImage?.getAttribute("src")).toBe(
    "/images/products/business-cards.webp"
  );
  // The rail carries the other kit angles (kit v2 ships four card shots).
  expect(
    screen.getByRole("button", { name: "View image 2" })
  ).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "View image 3" })
  ).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "View image 4" })
  ).toBeInTheDocument();

  const thumbnail = screen
    .getByRole("button", { name: "View image 2" })
    .querySelector("img");
  expect(thumbnail?.getAttribute("srcset")).toContain(
    "/images/products/business-cards-flatlay-240.webp 240w"
  );
  expect(thumbnail).toHaveAttribute("sizes", "80px");
  expect(document.body.innerHTML).not.toContain("old-photo.webp");
});

it("renders a door-hanger product with its own gallery photo and 1.9-markup from-price", async () => {
  const doorHanger = {
    ...product,
    id: 41,
    name: "Door Hangers 14PT + Matte Finish",
    slug: "door-hangers-14pt-matte-finish",
    sinaLiteProductId: "71",
    basePrice: 59.64,
    minQuantity: 100,
    maxQuantity: 100000,
    markup: 1.9,
    paperFinish: "14pt + Matte Finish",
    optionGroups: [
      {
        group: "size",
        label: "Size",
        values: [
          { optionId: 36, value: "8.5 x 3.5" },
          { optionId: 42, value: "4.25 x 11" },
        ],
      },
      {
        group: "Stock",
        label: "Printed Sides",
        values: [
          { optionId: 30, value: "Front only" },
          { optionId: 31, value: "Front and Back" },
        ],
      },
      {
        group: "Coating",
        label: "Coating",
        values: [{ optionId: 32, value: "Matte Finish" }],
      },
      {
        group: "Bindery",
        label: "Bindery",
        values: [{ optionId: 220, value: "1.25 Hole and Slit" }],
      },
      {
        group: "Turnaround",
        label: "Turnaround",
        values: [{ optionId: 1064, value: "4 - 6 Business Days" }],
      },
      {
        group: "qty",
        label: "Quantity",
        values: [
          { optionId: 7, value: "100" },
          { optionId: 9, value: "250" },
        ],
      },
    ],
    category: { id: 3, slug: "door-hangers", name: "Door Hangers" },
    image: "/images/products/door-hangers-14pt-matte-finish.webp",
    description: null,
  } as unknown as Product;

  vi.mocked(getActiveProductBySlug).mockResolvedValue(doorHanger);
  vi.mocked(getActiveCategories).mockResolvedValue([
    ...categories,
    {
      id: 3,
      slug: "door-hangers",
      name: "Door Hangers",
      description: null,
    },
  ] as unknown as Awaited<ReturnType<typeof getActiveCategories>>);
  vi.mocked(getActiveProducts).mockResolvedValue([doorHanger]);

  const element = await ProductPage({
    params: Promise.resolve({
      category: "door-hangers",
      product: "door-hangers-14pt-matte-finish",
    }),
  });
  render(<CartProvider>{element}</CartProvider>);

  expect(
    screen.getByRole("heading", {
      name: "Door Hangers 14PT + Matte Finish — Printing in Toronto",
    })
  ).toBeInTheDocument();
  // From price applies the seeded 1.9 markup (59.64 × 1.9 = 113.32 → $113,
  // not the 1.6 default's $95).
  const priceLine = screen.getByText("$113").closest("p");
  expect(priceLine?.textContent).toContain("From $113 for 100 door hangers");
  expect(screen.queryByText("$95")).toBeNull();

  // The gallery leads with the door hanger's own photo.
  const mainImage = document.querySelector("img[fetchpriority='high']");
  expect(mainImage?.getAttribute("src")).toBe(
    "/images/products/door-hangers-14pt-matte-finish.webp"
  );
});

it("applies a legacy ?config=<JSON> seed client-side after render", async () => {
  navigation.searchParams = new URLSearchParams({
    config: JSON.stringify({
      options: { size: 542, Stock: 7 },
      quantity: 500,
    }),
  });

  const element = await ProductPage({
    params: Promise.resolve({
      category: "business-cards",
      product: "business-cards-14pt-aq",
    }),
  });
  render(<CartProvider>{element}</CartProvider>);

  expect(screen.getByRole("button", { name: "3.5 x 1.75" })).toHaveAttribute(
    "aria-pressed",
    "true"
  );
  expect(screen.getByLabelText("Quantity")).toHaveValue("500");
});

it("prerenders every active product route from the catalogue", async () => {
  const params = await generateStaticParams();
  expect(params).toContainEqual({
    category: "business-cards",
    product: "business-cards-14pt-aq",
  });
});
