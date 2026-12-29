"use client";

import { logoutCustomer } from "@/actions/account-session";
import { StorefrontLink } from "@/components/storefront-link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { LuChevronDown, LuUser } from "react-icons/lu";
import { useHeaderAccount } from "./header-account";
import type { HeaderAccount } from "./types";

function accountLabel(account: HeaderAccount): string {
  const firstName = account?.name.trim().split(/\s+/)[0];
  return firstName || "My account";
}

/**
 * Header account entry. Signed out it offers a single sign-in/create-account
 * link; signed in it shows the customer's first name and links to the account
 * (orders, reorder and sign-out all live there or in this menu).
 */
export function AccountMenu({
  account: accountOverride,
}: {
  /** Explicit account (tests); otherwise read from the header session context. */
  account?: HeaderAccount;
} = {}) {
  const router = useRouter();
  const headerAccount = useHeaderAccount();
  // Explicit `account` is a test seam: signing out must clear it locally too,
  // otherwise a prop-supplied account stays signed in when there is no
  // provider (or the provider's context clears but the override wins).
  const [overrideSignedOut, setOverrideSignedOut] = useState(false);
  // A new explicit account prop (e.g. a fresh sign-in) clears the local
  // sign-out latch; the same prop stays suppressed after signing out.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset when the explicit prop changes
  useEffect(() => {
    setOverrideSignedOut(false);
  }, [accountOverride]);
  const account =
    accountOverride !== undefined && !overrideSignedOut
      ? accountOverride
      : (headerAccount?.account ?? null);
  const [open, setOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const signingOutRef = useRef(false);
  const signedIn = account?.signedIn === true;

  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open]);

  async function handleSignOut() {
    if (signingOutRef.current) return;
    signingOutRef.current = true;
    setSigningOut(true);
    try {
      await logoutCustomer();
      setOverrideSignedOut(true);
      headerAccount?.setSignedOut();
      setOpen(false);
      router.refresh();
    } catch {
      // The menu stays open so the customer can retry.
    } finally {
      signingOutRef.current = false;
      setSigningOut(false);
    }
  }

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex h-9 min-h-9 items-center gap-2 rounded-lg px-2.5 text-sm font-medium hover:bg-muted"
      >
        <LuUser className="size-5" aria-hidden="true" />
        {/* Fixed width keeps the late session label from shifting header actions. */}
        <span className="hidden w-24 flex-col items-start leading-tight lg:flex">
          <span className="w-full max-w-[9rem] truncate text-xs font-normal text-muted-foreground">
            {signedIn ? accountLabel(account) : "Sign in"}
          </span>
          <span className="text-sm leading-none">Account</span>
        </span>
        <LuChevronDown
          className="hidden size-3.5 text-muted-foreground lg:block"
          aria-hidden="true"
        />
      </button>
      {open && (
        <>
          <button
            type="button"
            aria-label="Close account menu"
            className="fixed inset-0 z-40 cursor-default"
            onClick={() => setOpen(false)}
          />
          <div
            role="menu"
            className="absolute right-0 top-full z-50 mt-2 w-56 rounded-xl border bg-card p-1.5 shadow-lg"
          >
            {signedIn ? (
              <>
                <StorefrontLink
                  href="/account"
                  role="menuitem"
                  onClick={() => setOpen(false)}
                  className="block rounded-lg px-3 py-2 text-sm font-medium hover:bg-muted"
                >
                  My account &amp; orders
                </StorefrontLink>
                <button
                  type="button"
                  role="menuitem"
                  onClick={handleSignOut}
                  disabled={signingOut}
                  className="block w-full rounded-lg px-3 py-2 text-left text-sm font-medium hover:bg-muted disabled:opacity-60"
                >
                  {signingOut ? "Signing out…" : "Sign out"}
                </button>
              </>
            ) : (
              <StorefrontLink
                href="/account"
                role="menuitem"
                onClick={() => setOpen(false)}
                className="block rounded-lg px-3 py-2 text-sm font-medium hover:bg-muted"
              >
                Sign in / Create account
              </StorefrontLink>
            )}
          </div>
        </>
      )}
    </div>
  );
}
