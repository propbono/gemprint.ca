import { LuLoader2 } from "react-icons/lu";

import { cn } from "@/utils/cn";

/**
 * Small, screen-reader-safe loading spinner. Pairs with a text label so the
 * accessible name always comes from the button's visible text, not the icon.
 */
export function Spinner({ className }: { className?: string }) {
  return (
    <LuLoader2
      className={cn("size-4 animate-spin", className)}
      aria-hidden="true"
    />
  );
}
