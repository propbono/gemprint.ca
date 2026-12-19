import { cn } from "@/utils/cn";
import type { ReactNode } from "react";

/**
 * Ink numbered circle — a rebuild design-system primitive for step badges
 * (configurator, checkout sections, confirmation timeline). `size-7
 * rounded-full bg-foreground font-mono` per the locked design system. Not used
 * by the header/hero/rail surfaces yet; it is set here so later slices reuse
 * one canonical implementation.
 */
export function StepCircle({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "flex size-7 items-center justify-center rounded-full bg-foreground font-mono text-xs text-background",
        className
      )}
    >
      {children}
    </span>
  );
}
