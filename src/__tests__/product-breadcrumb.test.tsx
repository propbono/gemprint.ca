import ProductPage from "@/app/(public)/print-products/[category]/[product]/page";
import { getActiveProductBySlug, getPricing } from "@/lib/payload-data";
import type { Product } from "@/payload-types";
import { render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/payload-data", () => ({
  getActiveProductBySlug: vi.fn(),
  getActiveCategories: vi.fn(async () => []),
  getActiveProducts: vi.fn(async () => []),
  getPricing: vi.fn(),
  getProductPriceRowsForProducts: vi.fn(async () => new Map()),
}));

vi.mock("@/components/product-configurator/product-configurator", () => ({
  ProductConfigurator: () => null,
}));

const product = {
  id: 1,
  name: "Business Cards",
  slug: "business-cards",
  sinaLiteProductId: "2",
  basePrice: 19,
  minQuantity: 250,
  maxQuantity: 500,
  markup: null,
  optionGroups: [],
  category: { id: 1, slug: "business-cards", name: "Stationery" },
  image: null,
  description: null,
} as unknown as Product;

describe("ProductPage breadcrumb", () => {
  beforeEach(() => {
    process.env.STOREFRONT_ENABLED = "true";
    vi.mocked(getActiveProductBySlug).mockResolvedValue(product);
    vi.mocked(getPricing).mockResolvedValue(null);
  });

  afterEach(() => {
    process.env.STOREFRONT_ENABLED = undefined;
    vi.clearAllMocks();
  });

  it("renders a semantic ordered-list breadcrumb with separators and aria-current", async () => {
    const element = await ProductPage({
      params: Promise.resolve({
        category: "business-cards",
        product: "business-cards",
      }),
      searchParams: Promise.resolve({}),
    });
    render(element);

    const nav = screen.getByRole("navigation", { name: "Breadcrumb" });
    const list = within(nav).getByRole("list");
    expect(list.tagName).toBe("OL");

    const home = within(nav).getByRole("link", { name: "Home" });
    expect(home).toHaveAttribute("href", "/");

    const all = within(nav).getByRole("link", { name: "Print Products" });
    expect(all).toHaveAttribute("href", "/print-products");

    const category = within(nav).getByRole("link", { name: "Stationery" });
    expect(category).toHaveAttribute("href", "/print-products/business-cards");

    const current = within(nav).getByText("Business Cards", {
      selector: "[aria-current='page']",
    });
    expect(current).toHaveAttribute("aria-current", "page");

    const separators = within(nav).getAllByText("/", {
      selector: "[aria-hidden='true']",
    });
    expect(separators).toHaveLength(3);
  });
});
