"use client";

import { logoutCustomer } from "@/actions/account";
import { cn } from "@/utils/cn";
import { PHONE_DISPLAY, PHONE_TEL } from "@/utils/constants";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { LuChevronRight, LuMenu, LuPhone, LuSearch } from "react-icons/lu";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
  DrawerTrigger,
} from "../ui/drawer";
import type { HeaderAccount, RebuildHeaderCategory } from "./types";

/**
 * Mobile left sheet: pill search, the product list, company links and a call
 * button. Reuses the repo's vaul `Drawer` primitive (no new deps).
 */
export function MobileMenu({
  categories,
  storefrontEnabled = false,
  account = null,
  className,
}: {
  categories: RebuildHeaderCategory[];
  storefrontEnabled?: boolean;
  account?: HeaderAccount;
  className?: string;
}) {
  const router = useRouter();
  const [signingOut, setSigningOut] = useState(false);
  const signingOutRef = useRef(false);
  const signedIn = account?.signedIn === true;

  async function handleSignOut() {
    if (signingOutRef.current) return;
    signingOutRef.current = true;
    setSigningOut(true);
    try {
      await logoutCustomer();
      router.refresh();
    } catch {
      // Stay signed in so the customer can retry.
    } finally {
      signingOutRef.current = false;
      setSigningOut(false);
    }
  }

  return (
    <Drawer direction="left">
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
            <form
              action="/print-products"
              method="get"
              className="relative mb-2"
            >
              <LuSearch
                className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <input
                type="search"
                name="q"
                placeholder="Search products"
                aria-label="Search products"
                className="h-11 w-full rounded-lg border bg-muted pl-9 pr-3 text-base outline-none"
              />
            </form>
            <p className="px-1 pb-1 font-mono text-xs uppercase tracking-wider text-muted-foreground">
              Products
            </p>
            {categories.map((category) => (
              <Link
                key={category.slug}
                href={`/print-products/${category.slug}`}
                className="flex items-center gap-3 rounded-lg p-2 hover:bg-muted"
              >
                <span className="relative flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted">
                  {category.image && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={category.image}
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
              </Link>
            ))}
            <div className="my-2 border-t" />
            {storefrontEnabled &&
              (signedIn ? (
                <>
                  <Link
                    href="/account"
                    className="flex items-center gap-2 rounded-lg px-2 py-2.5 text-sm font-medium hover:bg-muted"
                  >
                    My account
                  </Link>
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
                <Link
                  href="/account"
                  className="flex items-center gap-2 rounded-lg px-2 py-2.5 text-sm font-medium hover:bg-muted"
                >
                  Sign in / Create account
                </Link>
              ))}
            <Link
              href="/contact-us"
              className="flex items-center gap-2 rounded-lg px-2 py-2.5 text-sm font-medium hover:bg-muted"
            >
              Request quote
            </Link>
            <Link
              href="/about"
              className="flex items-center gap-2 rounded-lg px-2 py-2.5 text-sm font-medium hover:bg-muted"
            >
              About
            </Link>
            <Link
              href="/faq"
              className="flex items-center gap-2 rounded-lg px-2 py-2.5 text-sm font-medium hover:bg-muted"
            >
              FAQs
            </Link>
            <Link
              href="/contact-us"
              className="flex items-center gap-2 rounded-lg px-2 py-2.5 text-sm font-medium hover:bg-muted"
            >
              Contact us
            </Link>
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
