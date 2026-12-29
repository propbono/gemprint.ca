"use client";

import { useEffect, useState } from "react";

/**
 * Tailwind's `md` breakpoint (`768px`) as a tri-state: `null` until the client
 * effect has measured it, then `true` (desktop) / `false` (mobile). The header
 * search surfaces use this to mount only the combobox for the active
 * breakpoint (SSR renders the static fallback form for both slots).
 */
export const DESKTOP_SEARCH_QUERY = "(min-width: 768px)";

export function useIsDesktop(): boolean | null {
  const [isDesktop, setIsDesktop] = useState<boolean | null>(null);

  useEffect(() => {
    if (typeof window.matchMedia !== "function") {
      setIsDesktop(true);
      return;
    }
    const query = window.matchMedia(DESKTOP_SEARCH_QUERY);
    const update = () => setIsDesktop(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  return isDesktop;
}
