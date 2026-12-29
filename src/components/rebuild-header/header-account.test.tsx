import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  logoutCustomer: vi.fn(),
  refresh: vi.fn(),
  pathname: "/",
  fetch: vi.fn(),
}));

vi.mock("@/actions/account", () => ({
  logoutCustomer: mocks.logoutCustomer,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
  usePathname: () => mocks.pathname,
}));

import { notifyAccountChanged } from "@/lib/account-events";
import { AccountMenu } from "./account-menu";
import { HeaderAccountProvider } from "./header-account";

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.pathname = "/";
  mocks.logoutCustomer.mockResolvedValue(undefined);
  vi.stubGlobal("fetch", mocks.fetch);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("HeaderAccountProvider", () => {
  it("starts signed out, then shows the session fetched from /api/account/me", async () => {
    mocks.fetch.mockResolvedValue(
      jsonResponse({
        account: {
          signedIn: true,
          name: "Jane Doe",
          email: "jane@example.com",
        },
      })
    );

    render(
      <HeaderAccountProvider>
        <AccountMenu />
      </HeaderAccountProvider>
    );

    // Before the client fetch resolves the header is signed out.
    expect(
      screen.getByRole("button", { name: /sign in/i })
    ).toBeInTheDocument();

    await waitFor(() =>
      expect(screen.getByRole("button", { name: /jane/i })).toBeInTheDocument()
    );
    expect(mocks.fetch).toHaveBeenCalledWith(
      "/api/account/me",
      expect.objectContaining({ cache: "no-store" })
    );
  });

  it("stays signed out when the endpoint returns a null account", async () => {
    mocks.fetch.mockResolvedValue(jsonResponse({ account: null }));

    render(
      <HeaderAccountProvider>
        <AccountMenu />
      </HeaderAccountProvider>
    );

    await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(1));
    expect(
      screen.getByRole("button", { name: /sign in/i })
    ).toBeInTheDocument();
  });

  it("re-reads the session after client-side navigation", async () => {
    mocks.fetch.mockResolvedValue(jsonResponse({ account: null }));

    const { rerender } = render(
      <HeaderAccountProvider>
        <AccountMenu />
      </HeaderAccountProvider>
    );
    await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(1));

    mocks.pathname = "/account";
    rerender(
      <HeaderAccountProvider>
        <AccountMenu />
      </HeaderAccountProvider>
    );

    await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(2));
  });

  it("clears the account immediately after signing out", async () => {
    mocks.fetch.mockResolvedValue(
      jsonResponse({
        account: {
          signedIn: true,
          name: "Jane Doe",
          email: "jane@example.com",
        },
      })
    );

    render(
      <HeaderAccountProvider>
        <AccountMenu />
      </HeaderAccountProvider>
    );

    const trigger = await screen.findByRole("button", { name: /jane/i });
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("menuitem", { name: "Sign out" }));

    await waitFor(() => expect(mocks.logoutCustomer).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /sign in/i })
      ).toBeInTheDocument()
    );
    expect(mocks.refresh).toHaveBeenCalled();
  });
});

describe("HeaderAccountProvider session change events", () => {
  it("re-reads the session when an auth flow signals a change on the same pathname", async () => {
    mocks.fetch.mockResolvedValueOnce(jsonResponse({ account: null }));

    render(
      <HeaderAccountProvider>
        <AccountMenu />
      </HeaderAccountProvider>
    );

    await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(1));
    expect(
      screen.getByRole("button", { name: /sign in/i })
    ).toBeInTheDocument();

    // Signing in on /account keeps the same pathname; the auth form emits the
    // account-changed event instead of relying on a route change.
    mocks.fetch.mockResolvedValueOnce(
      jsonResponse({
        account: {
          signedIn: true,
          name: "Jane Doe",
          email: "jane@example.com",
        },
      })
    );
    act(() => {
      notifyAccountChanged();
    });

    await waitFor(() =>
      expect(screen.getByRole("button", { name: /jane/i })).toBeInTheDocument()
    );
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
  });
});
