"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { LuChevronDown, LuUser } from "react-icons/lu";

const ACCOUNT_ITEMS = [
  { href: "/account", label: "Sign in / Create account" },
  { href: "/account", label: "Track an order" },
  { href: "/account", label: "Reorder" },
];

/**
 * Header account entry. All entries route to `/account`, which renders the
 * sign-in form when logged out and the order list (track/reorder) when in —
 * so none of the dropdown items is a dead link.
 */
export function AccountMenu() {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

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

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex h-9 items-center gap-2 rounded-lg px-2.5 text-sm font-medium hover:bg-muted"
      >
        <LuUser className="size-5" aria-hidden="true" />
        <span className="hidden flex-col items-start leading-tight lg:flex">
          <span className="text-xs font-normal text-muted-foreground">
            Sign in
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
            {ACCOUNT_ITEMS.map((item) => (
              <Link
                key={item.label}
                href={item.href}
                role="menuitem"
                onClick={() => setOpen(false)}
                className="block rounded-lg px-3 py-2 text-sm font-medium hover:bg-muted"
              >
                {item.label}
              </Link>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
