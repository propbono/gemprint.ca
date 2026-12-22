import { cn } from "@/utils/cn";
import type { ReactNode } from "react";

/**
 * The rebuild design system's heading accent: a highlighter bar behind the
 * accented words of an H1–H4 (hero: "tomorrow.", "the game", "success
 * together", "Let's talk!"). The bar is decorative (`aria-hidden`) and sits
 * behind the text; contrast stays AA because the text colour is unchanged.
 */
export function Highlight({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <span className={cn("relative inline-block", className)}>
      <span className="relative z-10">{children}</span>
      <span
        aria-hidden="true"
        className="absolute inset-x-0 bottom-1 z-0 h-3 bg-primary/70 sm:h-4"
      />
    </span>
  );
}
