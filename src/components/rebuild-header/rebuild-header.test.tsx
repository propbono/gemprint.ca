import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getCurrentCustomer: vi.fn(),
}));

vi.mock("@/lib/customer-auth", () => ({
  getCurrentCustomer: mocks.getCurrentCustomer,
}));

vi.mock("next/image", () => ({
  default: () => null,
}));

vi.mock("./account-menu", () => ({
  AccountMenu: ({ account }: { account: unknown }) => (
    <div data-testid="account-menu">{JSON.stringify(account)}</div>
  ),
}));

vi.mock("./mobile-menu", () => ({
  MobileMenu: ({ account }: { account: unknown }) => (
    <div data-testid="mobile-menu">{JSON.stringify(account)}</div>
  ),
}));

vi.mock("./cart-link", () => ({
  RebuildCartLink: () => <div data-testid="cart-link" />,
}));

vi.mock("./category-nav", () => ({
  CategoryNav: () => <div data-testid="category-nav" />,
}));

vi.mock("./search-form", () => ({
  SearchForm: ({ categories }: { categories: unknown[] }) => (
    <div data-testid="search-form">{categories.length}</div>
  ),
  SearchFormFallback: () => <div data-testid="search-form-fallback" />,
}));

vi.mock("./mobile-header-search", () => ({
  MobileHeaderSearch: ({ categories }: { categories: unknown[] }) => (
    <div data-testid="mobile-header-search">{categories.length}</div>
  ),
}));

import { RebuildHeader } from "./rebuild-header";

const CATEGORY = {
  slug: "flyers",
  name: "Flyers",
  description: null,
  image: null,
  fromPrice: 29,
  blurb: null,
  featured: true,
  products: [],
};

const CUSTOMER = {
  id: 10,
  name: "Jane Doe",
  email: "jane@example.com",
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("RebuildHeader account session", () => {
  it("passes a serialisable signed-in account to the header menus", async () => {
    mocks.getCurrentCustomer.mockResolvedValue(CUSTOMER);

    render(await RebuildHeader({ categories: [CATEGORY] }));

    const expected = JSON.stringify({
      signedIn: true,
      name: "Jane Doe",
      email: "jane@example.com",
    });
    expect(screen.getByTestId("account-menu")).toHaveTextContent(expected);
    expect(screen.getByTestId("mobile-menu")).toHaveTextContent(expected);
    expect(screen.getByTestId("search-form")).toHaveTextContent("1");
    expect(screen.getByTestId("mobile-header-search")).toHaveTextContent("1");
  });

  it("passes null when signed out", async () => {
    mocks.getCurrentCustomer.mockResolvedValue(null);

    render(await RebuildHeader({ categories: [] }));

    expect(screen.getByTestId("account-menu")).toHaveTextContent("null");
    expect(screen.getByTestId("mobile-menu")).toHaveTextContent("null");
  });
});
