"use client";

import { cartCount } from "@/lib/cart";
import Link from "next/link";
import { useCart } from "./cart-provider";

/**
 * Unobtrusive header/menu cart entry with a count badge. Only rendered when
 * the storefront is enabled (see `Header`), and only shows the badge once the
 * cart has at least one line item.
 */
export function CartLink() {
  const { state } = useCart();
  const count = cartCount(state);
  return (
    <Link
      href="/cart"
      aria-label={
        count > 0 ? `Cart, ${count} item${count === 1 ? "" : "s"}` : "Cart"
      }
      className="relative ml-auto inline-flex items-center gap-2 rounded-md px-2 py-2 text-xl font-bold text-foreground transition duration-500 ease-in-out hover:text-primary lg:ml-0"
    >
      Cart
      {count > 0 && (
        <span
          data-testid="cart-badge"
          className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-primary px-1.5 text-xs font-bold text-primary-foreground"
        >
          {count}
        </span>
      )}
    </Link>
  );
}
