"use client";

import { logoutCustomer } from "@/actions/account-session";
import { StorefrontLink } from "@/components/storefront-link";
import { responsiveImage } from "@/lib/responsive-image";
import { cn } from "@/utils/cn";
import { PHONE_DISPLAY, PHONE_TEL } from "@/utils/constants";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { LuChevronRight, LuMenu, LuPhone } from "react-icons/lu";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
  DrawerTrigger,
} from "../ui/drawer";
import { useHeaderAccount } from "./header-account";
import { useSearchCatalogue } from "./search-catalogue";
import { SearchCombobox } from "./search-combobox";
import type { HeaderAccount, RebuildHeaderCategory } from "./types";

/**
 * Mobile left sheet: combobox search (same typeahead as the header pill,
 * submitting to `/search?q=…`), the product list, company links and a call
 * button. Reuses the repo's vaul `Drawer` primitive (no new deps).
 */
export function MobileMenu({
  categories,
  account: accountOverride,
  className,
}: {
  categories: RebuildHeaderCategory[];
  /** Explicit account (tests); otherwise read from the header session context. */
  account?: HeaderAccount;
  className?: string;
}) {
  const router = useRouter();
  const searchCatalogue = useSearchCatalogue();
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
  const signingOutRef = useRef(false);
  const signedIn = account?.signedIn === true;

  async function handleSignOut() {
    if (signingOutRef.current) return;
    signingOutRef.current = true;
    setSigningOut(true);
    try {
      await logoutCustomer();
      setOverrideSignedOut(true);
      headerAccount?.setSignedOut();
      // Close the drawer like the desktop menu does; the content has already
      // swapped to the signed-out links.
      setOpen(false);
      router.refresh();
    } catch {
      // Stay signed in so the customer can retry.
    } finally {
      signingOutRef.current = false;
      setSigningOut(false);
    }
  }

  return (
    <Drawer direction="left" open={open} onOpenChange={setOpen}>
      <DrawerTrigger
        aria-label="Open menu"
        className={cn(
          "flex size-9 items-center justify-center rounded-lg hover:bg-muted",
          className
        )}
      >
        <LuMenu className="size-5" aria-hidden="true" />
      </DrawerTrigger>
      <DrawerContent>
        <DrawerTitle className="flex h-12 items-center border-b px-4 text-base font-medium">
          Shop Gemprint
        </DrawerTitle>
        <DrawerDescription className="sr-only">
          Browse Gemprint products and services
        </DrawerDescription>
        <div className="flex flex-col overflow-y-auto">
          <div className="flex flex-col gap-1 p-4">
            <SearchCombobox
              categories={searchCatalogue}
              variant="drawer"
              id="drawer-search"
              label="Search products"
              placeholder="Search products"
              className="mb-2"
              onNavigate={() => setOpen(false)}
              onEscape={() => setOpen(false)}
            />
            <p className="px-1 pb-1 font-mono text-xs uppercase tracking-wider text-muted-foreground">
              Products
            </p>
            {categories.map((category) => (
              <StorefrontLink
                key={category.slug}
                href={`/print-products/${category.slug}`}
                className="flex items-center gap-3 rounded-lg p-2 hover:bg-muted"
              >
                <span className="relative flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted">
                  {category.image && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={category.image}
                      srcSet={responsiveImage(category.image).srcSet}
                      sizes="40px"
                      alt=""
                      className="absolute inset-0 h-full w-full object-cover"
                    />
                  )}
                </span>
                <span className="flex flex-1 flex-col">
                  <span className="text-sm font-medium">{category.name}</span>
                  {category.blurb && (
                    <span className="text-xs text-muted-foreground">
                      {category.blurb}
                    </span>
                  )}
                </span>
                <LuChevronRight
                  className="size-4 text-muted-foreground"
                  aria-hidden="true"
                />
              </StorefrontLink>
            ))}
            <div className="my-2 border-t" />
            {signedIn ? (
              <>
                <StorefrontLink
                  href="/account"
                  className="flex items-center gap-2 rounded-lg px-2 py-2.5 text-sm font-medium hover:bg-muted"
                >
                  My account
                </StorefrontLink>
                <button
                  type="button"
                  onClick={handleSignOut}
                  disabled={signingOut}
                  className="flex items-center gap-2 rounded-lg px-2 py-2.5 text-left text-sm font-medium hover:bg-muted disabled:opacity-60"
                >
                  {signingOut ? "Signing out…" : "Sign out"}
                </button>
              </>
            ) : (
              <StorefrontLink
                href="/account"
                className="flex items-center gap-2 rounded-lg px-2 py-2.5 text-sm font-medium hover:bg-muted"
              >
                Sign in / Create account
              </StorefrontLink>
            )}
            <StorefrontLink
              href="/contact-us"
              className="flex items-center gap-2 rounded-lg px-2 py-2.5 text-sm font-medium hover:bg-muted"
            >
              Request quote
            </StorefrontLink>
            <StorefrontLink
              href="/about"
              className="flex items-center gap-2 rounded-lg px-2 py-2.5 text-sm font-medium hover:bg-muted"
            >
              About
            </StorefrontLink>
            <StorefrontLink
              href="/faq"
              className="flex items-center gap-2 rounded-lg px-2 py-2.5 text-sm font-medium hover:bg-muted"
            >
              FAQs
            </StorefrontLink>
            <StorefrontLink
              href="/contact-us"
              className="flex items-center gap-2 rounded-lg px-2 py-2.5 text-sm font-medium hover:bg-muted"
            >
              Contact us
            </StorefrontLink>
          </div>
          <div className="border-t p-4">
            <a
              href={`tel:${PHONE_TEL}`}
              className="flex h-11 w-full items-center justify-center gap-2 rounded-lg border bg-background text-sm font-medium"
            >
              <LuPhone className="size-4" aria-hidden="true" />
              Call {PHONE_DISPLAY}
            </a>
          </div>
        </div>
      </DrawerContent>
    </Drawer>
  );
}
