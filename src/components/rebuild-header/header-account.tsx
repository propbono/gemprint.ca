"use client";

import {
  ACCOUNT_CHANGED_EVENT,
  ACCOUNT_STORAGE_SIGNAL_KEY,
  broadcastAccountChanged,
} from "@/lib/account-events";
import { usePathname } from "next/navigation";
import {
  type ReactNode,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { HeaderAccount } from "./types";

/**
 * Client-side header session state.
 *
 * The header shell is cacheable (no cookie read during SSR), so the signed-in
 * customer is fetched from `/api/account/me` after paint, re-read after
 * client-side navigations, and refreshed whenever an auth flow emits
 * `ACCOUNT_CHANGED_EVENT` (signing in/out on `/account` stays on the same
 * pathname, so a route change alone would miss it). It also re-reads when
 * another tab signs in/out (the `storage` signal from `account-events.ts`) or
 * when the tab becomes visible again after the session may have changed
 * elsewhere — a hidden tab otherwise keeps a stale session until navigation.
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
  // Monotonic request id: only the latest refresh may write state, and
  // `setSignedOut` invalidates any in-flight refresh so an earlier (stale)
  // response can never flip the header back to signed in.
  const requestIdRef = useRef(0);

  const refresh = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    try {
      const response = await fetch("/api/account/me", {
        headers: { accept: "application/json" },
        cache: "no-store",
      });
      if (requestId !== requestIdRef.current) return;
      if (!response.ok) {
        // An auth rejection clears the header; other failures keep the last
        // known state rather than flickering to signed out.
        if (response.status === 401 || response.status === 403) {
          setAccount(null);
        }
        return;
      }
      const data = (await response.json()) as { account?: HeaderAccount };
      if (requestId !== requestIdRef.current) return;
      setAccount(data.account ?? null);
    } catch {
      // Keep the last known state (e.g. offline); the header falls back to
      // "Sign in" until a fetch succeeds.
    }
  }, []);

  // Re-read the session whenever the route changes (e.g. after signing in or
  // out on /account); `pathname` is the trigger, not a value read here.
  // biome-ignore lint/correctness/useExhaustiveDependencies: refetch on route change
  useEffect(() => {
    refresh().catch(() => {});
  }, [pathname, refresh]);

  // Sign-in/out on /account keeps the same pathname and calls router.refresh(),
  // which does not re-run the effect above — the auth flows emit this event so
  // the header updates immediately.
  useEffect(() => {
    const onAccountChanged = () => {
      refresh().catch(() => {});
    };
    window.addEventListener(ACCOUNT_CHANGED_EVENT, onAccountChanged);
    return () =>
      window.removeEventListener(ACCOUNT_CHANGED_EVENT, onAccountChanged);
  }, [refresh]);

  // Restoring a page from the bfcache should not show a stale session.
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) refresh().catch(() => {});
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, [refresh]);

  // Signing in/out in another tab writes the storage signal; the browser fires
  // `storage` here (never in the tab that wrote it). Coming back to a tab that
  // was backgrounded while the session changed is covered by the same refresh
  // on `visibilitychange`.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== ACCOUNT_STORAGE_SIGNAL_KEY) {
        return;
      }
      refresh().catch(() => {});
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") refresh().catch(() => {});
    };
    window.addEventListener("storage", onStorage);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("storage", onStorage);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [refresh]);

  const setSignedOut = useCallback(() => {
    // Invalidate any in-flight refresh so it cannot restore the old account.
    requestIdRef.current += 1;
    setAccount(null);
    // Let the customer's other open tabs drop their session too.
    broadcastAccountChanged();
  }, []);

  const value = useMemo<HeaderAccountState>(
    () => ({ account, refresh, setSignedOut }),
    [account, refresh, setSignedOut]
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
