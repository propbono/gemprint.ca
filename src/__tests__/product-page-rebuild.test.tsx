import ProductPage from "@/app/(public)/print-products/[category]/[product]/page";
import { CartProvider } from "@/components/cart/cart-provider";
import {
  getActiveProductBySlug,
  getActiveProductsByCategory,
  getPricing,
} from "@/lib/payload-data";
import type { Product } from "@/payload-types";
import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@/lib/payload-data", () => ({
  getActiveProductBySlug: vi.fn(),
  getActiveProductsByCategory: vi.fn(),
  getPricing: vi.fn(),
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
      label: "Sides",
      values: [{ optionId: 7, value: "Single Sided" }],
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
  image: "/images/products/business-cards.webp",
  description: "Premium 14pt business cards, printed in Toronto.",
} as unknown as Product;

beforeEach(() => {
  process.env.STOREFRONT_ENABLED = "true";
  vi.mocked(getActiveProductBySlug).mockResolvedValue(product);
  vi.mocked(getActiveProductsByCategory).mockResolvedValue([]);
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
  process.env.STOREFRONT_ENABLED = undefined;
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("renders the rebuild product page surfaces and design primitives", async () => {
  const element = await ProductPage({
    params: Promise.resolve({
      category: "business-cards",
      product: "business-cards-14pt-aq",
    }),
    searchParams: Promise.resolve({}),
  });
  render(<CartProvider>{element}</CartProvider>);

  // Product header + configurator + supporting sections.
  expect(
    screen.getByRole("heading", {
      name: "Business Cards 14pt + AQ — Printing in Toronto",
    })
  ).toBeInTheDocument();
  expect(screen.getByText("Paper & finish")).toBeInTheDocument();
  expect(screen.getByText("Specifications")).toBeInTheDocument();
  expect(screen.getByText("FAQ")).toBeInTheDocument();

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
    searchParams: Promise.resolve({}),
  });
  render(<CartProvider>{element}</CartProvider>);

  const mainImage = document.querySelector("img[fetchpriority='high']");
  expect(mainImage?.getAttribute("src")).toBe(
    "/images/products/business-cards.webp"
  );
  // The rail carries the other kit angles.
  expect(
    screen.getByRole("button", { name: "View image 2" })
  ).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "View image 3" })
  ).toBeInTheDocument();
  expect(document.body.innerHTML).not.toContain("old-photo.webp");
});
