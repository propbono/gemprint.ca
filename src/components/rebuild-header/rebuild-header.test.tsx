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
  MobileMenu: ({
    account,
    storefrontEnabled,
  }: {
    account: unknown;
    storefrontEnabled?: boolean;
  }) => (
    <div data-testid="mobile-menu" data-enabled={String(storefrontEnabled)}>
      {JSON.stringify(account)}
    </div>
  ),
}));

vi.mock("./cart-link", () => ({
  RebuildCartLink: () => <div data-testid="cart-link" />,
}));

vi.mock("./category-nav", () => ({
  CategoryNav: () => <div data-testid="category-nav" />,
}));

vi.mock("./search-form", () => ({
  SearchForm: () => <div data-testid="search-form" />,
}));

import { RebuildHeader } from "./rebuild-header";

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

    render(await RebuildHeader({ categories: [] }));

    const expected = JSON.stringify({
      signedIn: true,
      name: "Jane Doe",
      email: "jane@example.com",
    });
    expect(screen.getByTestId("account-menu")).toHaveTextContent(expected);
    expect(screen.getByTestId("mobile-menu")).toHaveTextContent(expected);
  });

  it("passes null when signed out", async () => {
    mocks.getCurrentCustomer.mockResolvedValue(null);

    render(await RebuildHeader({ categories: [] }));

    expect(screen.getByTestId("account-menu")).toHaveTextContent("null");
    expect(screen.getByTestId("mobile-menu")).toHaveTextContent("null");
  });

  it("hides the account menu and skips the session read when the storefront flag is off", async () => {
    mocks.getCurrentCustomer.mockResolvedValue(CUSTOMER);

    render(await RebuildHeader({ categories: [], storefrontEnabled: false }));

    expect(screen.queryByTestId("account-menu")).not.toBeInTheDocument();
    expect(screen.getByTestId("mobile-menu")).toHaveAttribute(
      "data-enabled",
      "false"
    );
    expect(mocks.getCurrentCustomer).not.toHaveBeenCalled();
  });
});
