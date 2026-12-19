"use client";

import Link from "next/link";
import { LuUser } from "react-icons/lu";

/** Header account entry, shown only when the storefront is enabled. */
export function AccountLink() {
  return (
    <Link
      href="/account"
      aria-label="Account"
      className="relative ml-2 inline-flex items-center rounded-md p-2 text-foreground transition duration-500 ease-in-out hover:text-primary"
    >
      <LuUser aria-hidden="true" className="h-6 w-6" />
    </Link>
  );
}
