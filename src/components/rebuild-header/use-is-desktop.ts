"use client";

import { useEffect, useState } from "react";

/** Tailwind `md` breakpoint tri-state (`null` until measured) for exclusive mounts. */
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
