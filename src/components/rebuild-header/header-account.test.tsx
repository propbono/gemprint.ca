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

vi.mock("@/actions/account-session", () => ({
  logoutCustomer: mocks.logoutCustomer,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
  usePathname: () => mocks.pathname,
}));

import {
  ACCOUNT_STORAGE_SIGNAL_KEY,
  notifyAccountChanged,
} from "@/lib/account-events";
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

describe("HeaderAccountProvider request sequencing", () => {
  it("ignores a stale refresh response that resolves after a newer one", async () => {
    let resolveFirst: (r: Response) => void = () => {};
    let resolveSecond: (r: Response) => void = () => {};
    mocks.fetch
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveFirst = resolve;
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveSecond = resolve;
          })
      );

    render(
      <HeaderAccountProvider>
        <AccountMenu />
      </HeaderAccountProvider>
    );
    await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(1));

    // A second trigger (auth change) starts a newer request.
    act(() => {
      notifyAccountChanged();
    });
    await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(2));

    // The newer request resolves signed in, then the older one resolves null.
    resolveSecond(
      jsonResponse({
        account: {
          signedIn: true,
          name: "Jane Doe",
          email: "jane@example.com",
        },
      })
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /jane/i })).toBeInTheDocument()
    );

    resolveFirst(jsonResponse({ account: null }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByRole("button", { name: /jane/i })).toBeInTheDocument();
  });

  it("does not restore a signed-in account from an in-flight refresh after signing out", async () => {
    let resolveRefresh: (r: Response) => void = () => {};
    mocks.fetch
      .mockResolvedValueOnce(
        jsonResponse({
          account: {
            signedIn: true,
            name: "Jane Doe",
            email: "jane@example.com",
          },
        })
      )
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveRefresh = resolve;
          })
      );

    render(
      <HeaderAccountProvider>
        <AccountMenu />
      </HeaderAccountProvider>
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /jane/i })).toBeInTheDocument()
    );

    // Signing out starts a refresh via the account-changed event, then clears.
    act(() => {
      notifyAccountChanged();
    });
    await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(2));
    const trigger = screen.getByRole("button", { name: /jane/i });
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("menuitem", { name: "Sign out" }));
    await waitFor(() => expect(mocks.logoutCustomer).toHaveBeenCalled());

    // The earlier refresh now resolves with the old session; it must be ignored.
    resolveRefresh(
      jsonResponse({
        account: {
          signedIn: true,
          name: "Jane Doe",
          email: "jane@example.com",
        },
      })
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(
      screen.getByRole("button", { name: /sign in/i })
    ).toBeInTheDocument();
  });

  it("clears the account when the session endpoint answers 401", async () => {
    mocks.fetch
      .mockResolvedValueOnce(
        jsonResponse({
          account: {
            signedIn: true,
            name: "Jane Doe",
            email: "jane@example.com",
          },
        })
      )
      .mockResolvedValueOnce(new Response(null, { status: 401 }));

    render(
      <HeaderAccountProvider>
        <AccountMenu />
      </HeaderAccountProvider>
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /jane/i })).toBeInTheDocument()
    );

    act(() => {
      notifyAccountChanged();
    });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /sign in/i })
      ).toBeInTheDocument()
    );
  });
});

describe("HeaderAccountProvider cross-tab sync", () => {
  const SIGNED_IN = {
    account: {
      signedIn: true,
      name: "Jane Doe",
      email: "jane@example.com",
    },
  };

  it("re-reads the session when another tab writes the storage signal", async () => {
    mocks.fetch.mockResolvedValueOnce(jsonResponse({ account: null }));

    render(
      <HeaderAccountProvider>
        <AccountMenu />
      </HeaderAccountProvider>
    );
    await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(1));

    mocks.fetch.mockResolvedValueOnce(jsonResponse(SIGNED_IN));
    act(() => {
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: ACCOUNT_STORAGE_SIGNAL_KEY,
          newValue: "1",
        })
      );
    });

    await waitFor(() =>
      expect(screen.getByRole("button", { name: /jane/i })).toBeInTheDocument()
    );
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
  });

  it("ignores storage writes for unrelated keys", async () => {
    mocks.fetch.mockResolvedValue(jsonResponse({ account: null }));

    render(
      <HeaderAccountProvider>
        <AccountMenu />
      </HeaderAccountProvider>
    );
    await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(1));

    act(() => {
      window.dispatchEvent(
        new StorageEvent("storage", { key: "cart", newValue: "[]" })
      );
    });

    await act(async () => {
      await Promise.resolve();
    });
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });

  it("re-reads the session when the tab becomes visible again", async () => {
    mocks.fetch.mockResolvedValueOnce(jsonResponse({ account: null }));

    render(
      <HeaderAccountProvider>
        <AccountMenu />
      </HeaderAccountProvider>
    );
    await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(1));

    const visibility = vi.spyOn(document, "visibilityState", "get");
    visibility.mockReturnValue("visible");
    mocks.fetch.mockResolvedValueOnce(jsonResponse(SIGNED_IN));
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });

    await waitFor(() =>
      expect(screen.getByRole("button", { name: /jane/i })).toBeInTheDocument()
    );
    visibility.mockRestore();
  });

  it("broadcasts the local sign-out to other tabs", async () => {
    mocks.fetch.mockResolvedValue(jsonResponse(SIGNED_IN));

    render(
      <HeaderAccountProvider>
        <AccountMenu />
      </HeaderAccountProvider>
    );
    const trigger = await screen.findByRole("button", { name: /jane/i });
    window.localStorage.removeItem(ACCOUNT_STORAGE_SIGNAL_KEY);
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("menuitem", { name: "Sign out" }));

    await waitFor(() => expect(mocks.logoutCustomer).toHaveBeenCalled());
    await waitFor(() =>
      expect(
        window.localStorage.getItem(ACCOUNT_STORAGE_SIGNAL_KEY)
      ).not.toBeNull()
    );
  });
});
