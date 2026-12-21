import { isStorefrontEnabled } from "@/lib/storefront";
import { cn } from "@/utils/cn";
import type { ReactNode } from "react";

type HeadingProps = {
  as?: "h1" | "h2" | "h3" | "p";
  children: ReactNode;
  className?: string;
};

export const Heading = ({ as = "h2", children, className }: HeadingProps) => {
  const rebuild = isStorefrontEnabled();
  if (as === "h1") {
    return (
      <h1
        className={cn(
          rebuild
            ? "mb-4 text-pretty text-3xl font-bold tracking-tight text-foreground sm:text-4xl"
            : "mb-2 text-pretty text-center text-2xl font-bold text-foreground lg:mb-4 lg:text-left lg:text-4xl",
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
          rebuild
            ? "mb-3 text-pretty text-2xl font-bold tracking-tight text-foreground sm:text-3xl"
            : "mb-2 text-pretty text-center text-xl font-bold text-secondary-foreground lg:mb-4 lg:text-left lg:text-3xl",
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
          rebuild
            ? "mb-2 text-pretty text-lg font-bold text-foreground sm:text-xl"
            : "mb-5 text-pretty text-center text-lg font-bold text-secondary-foreground lg:text-left lg:text-2xl",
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
          rebuild
            ? "mb-5 max-w-2xl leading-relaxed text-muted-foreground sm:text-lg"
            : "mb-5 max-w-[85%] leading-normal text-muted-foreground sm:text-lg sm:leading-7",
          className
        )}
      >
        {children}
      </p>
    );
  }
};
