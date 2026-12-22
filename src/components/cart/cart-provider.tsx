"use client";

import {
  EMPTY_CART,
  cartReducer,
  parseStoredCart,
  type CartAction,
  type CartState,
} from "@/lib/cart";
import {
  createContext,
  useContext,
  useEffect,
  useReducer,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
} from "react";

const STORAGE_KEY = "gemprint:cart:v1";

type CartContextValue = {
  state: CartState;
  dispatch: Dispatch<CartAction>;
  /** True once the localStorage hydrate has run (client-only, one render late). */
  hydrated: boolean;
};

const CartContext = createContext<CartContextValue | null>(null);

/**
 * Client-side cart store. Hydrates from localStorage once on mount (so SSR and
 * the first client render agree), then persists every change back. The cart
 * survives reloads and lives entirely in the browser until checkout.
 */
export function CartProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(cartReducer, EMPTY_CART);
  const hydratedRef = useRef(false);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    let stored: unknown = null;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) stored = JSON.parse(raw);
    } catch {
      stored = null;
    }
    const lines = parseStoredCart(stored);
    if (lines.length > 0) {
      dispatch({ type: "hydrate", lines });
    }
    hydratedRef.current = true;
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydratedRef.current) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // localStorage may be unavailable (private mode); the cart just won't persist.
    }
  }, [state]);

  return (
    <CartContext.Provider value={{ state, dispatch, hydrated }}>
      {children}
    </CartContext.Provider>
  );
}

export function useCart(): CartContextValue {
  const context = useContext(CartContext);
  if (!context) {
    throw new Error("useCart must be used within a CartProvider");
  }
  return context;
}
