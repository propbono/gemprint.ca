"use client";

import { usePathname } from "next/navigation";
import {
  type ReactNode,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import type { HeaderAccount } from "./types";

/**
 * Client-side header session state.
 *
 * The header shell is cacheable (no cookie read during SSR), so the signed-in
 * customer is fetched from `/api/account/me` after paint and re-read after
 * client-side navigations (signing in or out on `/account` updates the header).
 * Consumers fall back to "signed out" until the fetch resolves.
 */
type HeaderAccountState = {
  account: HeaderAccount;
  /** Re-read the session from `/api/account/me`. */
  refresh: () => Promise<void>;
  /** Drop the session locally (after a successful sign-out). */
  setSignedOut: () => void;
};

const HeaderAccountContext = createContext<HeaderAccountState | null>(null);

export function HeaderAccountProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [account, setAccount] = useState<HeaderAccount>(null);

  const refresh = useCallback(async () => {
    try {
      const response = await fetch("/api/account/me", {
        headers: { accept: "application/json" },
        cache: "no-store",
      });
      if (!response.ok) return;
      const data = (await response.json()) as { account?: HeaderAccount };
      setAccount(data.account ?? null);
    } catch {
      // Keep the last known state; the header falls back to "Sign in".
    }
  }, []);

  // Re-read the session whenever the route changes (e.g. after signing in or
  // out on /account); `pathname` is the trigger, not a value read here.
  // biome-ignore lint/correctness/useExhaustiveDependencies: refetch on route change
  useEffect(() => {
    refresh().catch(() => {});
  }, [pathname, refresh]);

  const value = useMemo<HeaderAccountState>(
    () => ({
      account,
      refresh,
      setSignedOut: () => setAccount(null),
    }),
    [account, refresh]
  );

  return (
    <HeaderAccountContext.Provider value={value}>
      {children}
    </HeaderAccountContext.Provider>
  );
}

/** Header session state; `null` when rendered outside the provider (tests). */
export function useHeaderAccount(): HeaderAccountState | null {
  return useContext(HeaderAccountContext);
}
