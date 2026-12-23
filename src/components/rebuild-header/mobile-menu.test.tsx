import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  logoutCustomer: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("@/actions/account", () => ({
  logoutCustomer: mocks.logoutCustomer,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));

vi.mock("../ui/drawer", () => ({
  Drawer: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  DrawerTrigger: ({
    children,
    ...props
  }: { children: ReactNode } & Record<string, unknown>) => (
    <button type="button" {...props}>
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

beforeEach(() => {
  vi.clearAllMocks();
  mocks.logoutCustomer.mockResolvedValue(undefined);
});

describe("MobileMenu account entry", () => {
  it("signed out links to sign in / create account", () => {
    render(<MobileMenu categories={[]} storefrontEnabled account={null} />);

    expect(
      screen.getByRole("link", { name: "Sign in / Create account" })
    ).toHaveAttribute("href", "/account");
    expect(screen.queryByText("Sign out")).not.toBeInTheDocument();
    expect(screen.queryByText("Track an order")).not.toBeInTheDocument();
    expect(screen.queryByText("Reorder")).not.toBeInTheDocument();
  });

  it("signed in shows My account and a working Sign out action", async () => {
    render(
      <MobileMenu
        categories={[]}
        storefrontEnabled
        account={{
          signedIn: true,
          name: "Jane Doe",
          email: "jane@example.com",
        }}
      />
    );

    expect(screen.getByRole("link", { name: "My account" })).toHaveAttribute(
      "href",
      "/account"
    );
    expect(
      screen.queryByRole("link", { name: "Sign in / Create account" })
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));

    await waitFor(() => expect(mocks.logoutCustomer).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalledTimes(1));
  });

  it("hides the account entry when the storefront flag is off", () => {
    render(
      <MobileMenu
        categories={[]}
        storefrontEnabled={false}
        account={{
          signedIn: true,
          name: "Jane Doe",
          email: "jane@example.com",
        }}
      />
    );

    expect(
      screen.queryByRole("link", { name: /account/i })
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Sign out")).not.toBeInTheDocument();
  });
});
