"use client";

import { cartCount } from "@/lib/cart";
import { StorefrontLink } from "@/components/storefront-link";
import { LuShoppingCart } from "react-icons/lu";
import { useCart } from "../cart/cart-provider";

/**
 * Rebuild header cart entry: ghost (no cyan fill) with an ink count badge,
 * per the approved rebuild design.
 */
export function RebuildCartLink() {
  const { state } = useCart();
  const count = cartCount(state);
  return (
    <StorefrontLink
      href="/cart"
      aria-label={
        count > 0 ? `Cart, ${count} item${count === 1 ? "" : "s"}` : "Cart"
      }
      className="relative ml-1 flex h-9 items-center gap-1.5 rounded-lg px-2 text-sm font-medium hover:bg-muted sm:gap-2 sm:px-3"
    >
      <LuShoppingCart className="size-5" aria-hidden="true" />
      <span className="hidden sm:inline">Cart</span>
      <span
        data-testid={count > 0 ? "cart-badge" : undefined}
        aria-hidden={count > 0 ? undefined : true}
        className={`flex h-5 min-w-5 items-center justify-center rounded-full bg-foreground px-1 font-mono text-xs text-background ${count > 0 ? "" : "invisible"}`}
      >
        {count > 0 ? count : 0}
      </span>
    </StorefrontLink>
  );
}
