import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/image", () => ({
  default: () => null,
}));

vi.mock("./account-menu", () => ({
  AccountMenu: () => <div data-testid="account-menu" />,
}));

vi.mock("./mobile-menu", () => ({
  MobileMenu: ({ categories }: { categories: unknown[] }) => (
    <div data-testid="mobile-menu">{categories.length}</div>
  ),
}));

vi.mock("./header-account", () => ({
  HeaderAccountProvider: ({ children }: { children: ReactNode }) => (
    <div data-testid="account-provider">{children}</div>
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
import type { RebuildHeaderCategory } from "./types";

const CATEGORY: RebuildHeaderCategory = {
  slug: "flyers",
  name: "Flyers",
  description: null,
  image: null,
  fromPrice: 29,
  blurb: null,
  featured: true,
  products: [],
};

describe("RebuildHeader shell", () => {
  it("renders the cacheable, session-free shell with both search surfaces", () => {
    render(<RebuildHeader categories={[CATEGORY]} />);

    expect(screen.getByTestId("account-provider")).toBeInTheDocument();
    expect(screen.getByTestId("account-menu")).toBeInTheDocument();
    expect(screen.getByTestId("mobile-menu")).toHaveTextContent("1");
    expect(screen.getByTestId("search-form")).toHaveTextContent("1");
    expect(screen.getByTestId("mobile-header-search")).toHaveTextContent("1");
    expect(screen.getByTestId("category-nav")).toBeInTheDocument();
  });

  it("renders without any categories", () => {
    render(<RebuildHeader categories={[]} />);

    expect(screen.getByTestId("mobile-menu")).toHaveTextContent("0");
    expect(screen.getByTestId("search-form")).toHaveTextContent("0");
  });
});
