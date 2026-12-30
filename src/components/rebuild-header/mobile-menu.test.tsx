import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  logoutCustomer: vi.fn(),
  refresh: vi.fn(),
  push: vi.fn(),
  drawerOnOpenChange: null as ((open: boolean) => void) | null,
}));

vi.mock("@/actions/account-session", () => ({
  logoutCustomer: mocks.logoutCustomer,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh, push: mocks.push }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("../ui/drawer", () => ({
  Drawer: ({
    children,
    open,
    onOpenChange,
  }: {
    children: ReactNode;
    open?: boolean;
    onOpenChange?: (open: boolean) => void;
  }) => {
    mocks.drawerOnOpenChange = onOpenChange ?? null;
    return (
      <div data-testid="drawer" data-open={open ? "true" : "false"}>
        {children}
      </div>
    );
  },
  DrawerTrigger: ({
    children,
    ...props
  }: { children: ReactNode } & Record<string, unknown>) => (
    <button
      type="button"
      {...props}
      onClick={() => mocks.drawerOnOpenChange?.(true)}
    >
      {children}
    </button>
  ),
  DrawerContent: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  DrawerTitle: ({ children }: { children: ReactNode }) => <h2>{children}</h2>,
  DrawerDescription: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
}));

import { MobileMenu } from "./mobile-menu";
import { SearchCatalogueProvider } from "./search-catalogue";

function renderMenu(
  categories: ComponentProps<typeof MobileMenu>["categories"],
  account: ComponentProps<typeof MobileMenu>["account"]
) {
  return render(
    <SearchCatalogueProvider categories={categories}>
      <MobileMenu categories={categories} account={account} />
    </SearchCatalogueProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.logoutCustomer.mockResolvedValue(undefined);
});

describe("MobileMenu search", () => {
  it("renders the typeahead combobox targeting /search with matched products", () => {
    renderMenu(
      [
        {
          slug: "flyers",
          name: "Flyers",
          description: null,
          image: null,
          fromPrice: 29,
          blurb: "Full colour, single or double sided",
          featured: true,
          products: [
            {
              slug: "flyers-100lb-gloss-text",
              name: "Flyers 100lb Gloss Text",
              description: null,
              image: null,
              fromPrice: 29,
            },
          ],
        },
      ],
      null
    );

    const input = screen.getByRole("combobox", { name: "Search products" });
    expect(input).toHaveAttribute("name", "q");
    expect(input.closest("form")).toHaveAttribute("action", "/search");

    fireEvent.change(input, { target: { value: "100lb" } });
    const options = screen.getAllByRole("option");
    expect(options[0]).toHaveTextContent("Flyers 100lb Gloss Text");
    expect(options[0]).toHaveAttribute(
      "href",
      "/print-products/flyers/flyers-100lb-gloss-text"
    );

    fireEvent.click(options[0]);
    expect(mocks.push).toHaveBeenCalledWith(
      "/print-products/flyers/flyers-100lb-gloss-text"
    );
  });
});

describe("MobileMenu account entry", () => {
  it("signed out links to sign in / create account", () => {
    renderMenu([], null);

    expect(
      screen.getByRole("link", { name: "Sign in / Create account" })
    ).toHaveAttribute("href", "/account");
    expect(screen.queryByText("Sign out")).not.toBeInTheDocument();
    expect(screen.queryByText("Track an order")).not.toBeInTheDocument();
    expect(screen.queryByText("Reorder")).not.toBeInTheDocument();
  });

  it("signed in shows My account and a working Sign out action", async () => {
    const { rerender } = renderMenu([], {
      signedIn: true,
      name: "Jane Doe",
      email: "jane@example.com",
    });

    expect(screen.getByRole("link", { name: "My account" })).toHaveAttribute(
      "href",
      "/account"
    );
    expect(
      screen.queryByRole("link", { name: "Sign in / Create account" })
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    expect(screen.getByTestId("drawer")).toHaveAttribute("data-open", "true");
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));

    await waitFor(() => expect(mocks.logoutCustomer).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalledTimes(1));
    // The drawer closes (like the desktop menu) and the content swaps signed out.
    await waitFor(() =>
      expect(screen.getByTestId("drawer")).toHaveAttribute("data-open", "false")
    );
    expect(
      screen.getByRole("link", { name: "Sign in / Create account" })
    ).toBeInTheDocument();

    // A later explicit account prop can still show a fresh sign-in.
    rerender(
      <SearchCatalogueProvider categories={[]}>
        <MobileMenu
          categories={[]}
          account={{
            signedIn: true,
            name: "John Smith",
            email: "john@example.com",
          }}
        />
      </SearchCatalogueProvider>
    );
    expect(
      screen.getByRole("button", { name: "Sign out" })
    ).toBeInTheDocument();
  });
});
