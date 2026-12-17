"use client";

import { cartCount } from "@/lib/cart";
import Link from "next/link";
import { LuShoppingCart } from "react-icons/lu";
import { useCart } from "./cart-provider";

/**
 * Unobtrusive header cart entry with a count badge. Rendered only when the
 * storefront is enabled (see `Header`); the badge shows once the cart has at
 * least one line item.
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
      className="relative ml-2 inline-flex items-center rounded-md p-2 text-foreground transition duration-500 ease-in-out hover:text-primary"
    >
      <LuShoppingCart aria-hidden="true" className="h-6 w-6" />
      {count > 0 && (
        <span
          data-testid="cart-badge"
          className="absolute -right-1 -top-1 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 text-xs font-bold text-primary-foreground"
        >
          {count}
        </span>
      )}
    </Link>
  );
}
