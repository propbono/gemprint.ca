import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  logoutCustomer: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("@/actions/account-session", () => ({
  logoutCustomer: mocks.logoutCustomer,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));

import { AccountMenu } from "./account-menu";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.logoutCustomer.mockResolvedValue(undefined);
});

describe("AccountMenu", () => {
  it("signed out shows Sign in and a single sign-in/create-account item", () => {
    render(<AccountMenu account={null} />);

    const trigger = screen.getByRole("button", { name: /sign in/i });
    fireEvent.click(trigger);

    const item = screen.getByRole("menuitem", {
      name: "Sign in / Create account",
    });
    expect(item).toHaveAttribute("href", "/account");
    expect(
      screen.queryByRole("menuitem", { name: /track an order/i })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("menuitem", { name: /reorder/i })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("menuitem", { name: /sign out/i })
    ).not.toBeInTheDocument();
  });

  it("signed in shows the customer's first name and account/sign-out items", () => {
    render(
      <AccountMenu
        account={{
          signedIn: true,
          name: "Jane Doe",
          email: "jane@example.com",
        }}
      />
    );

    const trigger = screen.getByRole("button", { name: /jane/i });
    expect(trigger).not.toHaveTextContent(/\bSign in\b/i);

    fireEvent.click(trigger);

    const accountItem = screen.getByRole("menuitem", {
      name: "My account & orders",
    });
    expect(accountItem).toHaveAttribute("href", "/account");
    expect(
      screen.getByRole("menuitem", { name: "Sign out" })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("menuitem", { name: /track an order/i })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("menuitem", { name: /^reorder$/i })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("menuitem", { name: /sign in \/ create account/i })
    ).not.toBeInTheDocument();
  });

  it("keeps a fixed-width label column between signed-out and signed-in states", () => {
    const { rerender } = render(<AccountMenu account={null} />);
    expect(screen.getByText("Sign in").parentElement).toHaveClass("w-24");

    rerender(
      <AccountMenu
        account={{
          signedIn: true,
          name: "Jane Doe",
          email: "jane@example.com",
        }}
      />
    );
    expect(screen.getByText("Jane").parentElement).toHaveClass("w-24");
  });

  it("falls back to My account when the customer has no name", () => {
    render(
      <AccountMenu
        account={{ signedIn: true, name: "", email: "jane@example.com" }}
      />
    );

    expect(
      screen.getByRole("button", { name: /my account/i })
    ).toBeInTheDocument();
  });

  it("signs the customer out through the customer logout action", async () => {
    render(
      <AccountMenu
        account={{
          signedIn: true,
          name: "Jane Doe",
          email: "jane@example.com",
        }}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /jane/i }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Sign out" }));

    await waitFor(() => expect(mocks.logoutCustomer).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalledTimes(1));
  });

  it("drops a prop-supplied account after signing out", async () => {
    const { rerender } = render(
      <AccountMenu
        account={{
          signedIn: true,
          name: "Jane Doe",
          email: "jane@example.com",
        }}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /jane/i }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Sign out" }));

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /sign in/i })
      ).toBeInTheDocument()
    );

    // A later explicit account prop can still show a fresh sign-in.
    rerender(
      <AccountMenu
        account={{
          signedIn: true,
          name: "John Smith",
          email: "john@example.com",
        }}
      />
    );
    expect(screen.getByRole("button", { name: /john/i })).toBeInTheDocument();
  });
});
