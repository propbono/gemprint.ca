import { cn } from "@/utils/cn";
import type { ReactNode } from "react";

type HeadingProps = {
  as?: "h1" | "h2" | "h3" | "p";
  children: ReactNode;
  className?: string;
};

/**
 * Shared heading primitive, restyled to the rebuild-kit language: left-aligned,
 * press-ink (`text-foreground`), tight tracking. Colours re-theme automatically
 * through the dual `:root` / `.rebuild` design tokens.
 */
export const Heading = ({ as = "h2", children, className }: HeadingProps) => {
  if (as === "h1") {
    return (
      <h1
        className={cn(
          "mb-4 text-pretty text-3xl font-bold tracking-tight text-foreground sm:text-4xl",
          className
        )}
      >
        {children}
      </h1>
    );
  }
  if (as === "h2") {
    return (
      <h2
        className={cn(
          "mb-3 text-pretty text-2xl font-bold tracking-tight text-foreground sm:text-3xl",
          className
        )}
      >
        {children}
      </h2>
    );
  }
  if (as === "h3") {
    return (
      <h3
        className={cn(
          "mb-2 text-pretty text-lg font-bold text-foreground sm:text-xl",
          className
        )}
      >
        {children}
      </h3>
    );
  }
  if (as === "p") {
    return (
      <p
        className={cn(
          "mb-5 max-w-2xl leading-relaxed text-muted-foreground sm:text-lg",
          className
        )}
      >
        {children}
      </p>
    );
  }
};
