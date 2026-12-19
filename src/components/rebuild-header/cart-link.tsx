"use client";

import { cartCount } from "@/lib/cart";
import Link from "next/link";
import { LuShoppingCart } from "react-icons/lu";
import { useCart } from "../cart/cart-provider";

/**
 * Rebuild header cart entry: ghost (no cyan fill) with an ink count badge,
 * per the approved rebuild design. Rendered only when the storefront is
 * enabled (the rebuild header itself is storefront-gated).
 */
export function RebuildCartLink() {
  const { state } = useCart();
  const count = cartCount(state);
  return (
    <Link
      href="/cart"
      aria-label={
        count > 0 ? `Cart, ${count} item${count === 1 ? "" : "s"}` : "Cart"
      }
      className="relative ml-1 flex h-9 items-center gap-1.5 rounded-lg px-2 text-sm font-medium hover:bg-muted sm:gap-2 sm:px-3"
    >
      <LuShoppingCart className="size-5" aria-hidden="true" />
      <span className="hidden sm:inline">Cart</span>
      {count > 0 && (
        <span
          data-testid="cart-badge"
          className="flex h-5 min-w-5 items-center justify-center rounded-full bg-foreground px-1 font-mono text-xs text-background"
        >
          {count}
        </span>
      )}
    </Link>
  );
}
