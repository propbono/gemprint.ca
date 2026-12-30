import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  logoutCustomer: vi.fn(),
  push: vi.fn(),
  refresh: vi.fn(),
  pathname: "/account",
  fetch: vi.fn(),
}));

vi.mock("@/actions/account-session", () => ({
  logoutCustomer: mocks.logoutCustomer,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push, refresh: mocks.refresh }),
  usePathname: () => mocks.pathname,
}));

import { AccountMenu } from "@/components/rebuild-header/account-menu";
import { HeaderAccountProvider } from "@/components/rebuild-header/header-account";
import { ACCOUNT_STORAGE_SIGNAL_KEY } from "@/lib/account-events";
import { LogoutButton } from "./logout-button";

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.pathname = "/account";
  mocks.logoutCustomer.mockResolvedValue(undefined);
  vi.stubGlobal("fetch", mocks.fetch);
  mocks.fetch.mockResolvedValue(
    jsonResponse({
      account: {
        signedIn: true,
        name: "Jane Doe",
        email: "jane@example.com",
      },
    })
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("LogoutButton", () => {
  it("signs out, clears the header account immediately and returns home", async () => {
    render(
      <HeaderAccountProvider>
        <AccountMenu />
        <LogoutButton />
      </HeaderAccountProvider>
    );

    await waitFor(() =>
      expect(screen.getByRole("button", { name: /jane/i })).toBeInTheDocument()
    );

    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));

    await waitFor(() => expect(mocks.logoutCustomer).toHaveBeenCalledTimes(1));
    // The header flips to signed-out without waiting for a refresh round-trip.
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /sign in/i })
      ).toBeInTheDocument()
    );
    expect(mocks.push).toHaveBeenCalledWith("/");
    expect(mocks.refresh).toHaveBeenCalled();
  });

  it("publishes a single cross-tab signal and no extra session fetch", async () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    render(
      <HeaderAccountProvider>
        <AccountMenu />
        <LogoutButton />
      </HeaderAccountProvider>
    );

    await waitFor(() =>
      expect(screen.getByRole("button", { name: /jane/i })).toBeInTheDocument()
    );
    mocks.fetch.mockClear();

    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));

    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/"));
    const signalWrites = setItem.mock.calls.filter(
      ([key]) => key === ACCOUNT_STORAGE_SIGNAL_KEY
    );
    expect(signalWrites).toHaveLength(1);
    expect(mocks.fetch).not.toHaveBeenCalled();
    setItem.mockRestore();
  });
});
