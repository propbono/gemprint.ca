import { cn } from "@/utils/cn";
import type { ReactNode } from "react";

type ContainerProps = {
  children: ReactNode;
  className?: string;
};

export const Container = ({ children, className }: ContainerProps) => {
  return (
    <div
      className={cn(
        "relative mx-auto w-full max-w-[var(--container-max)] px-[var(--container-px)] py-6 lg:pt-[var(--header-offset)]",
        className
      )}
    >
      {children}
    </div>
  );
};
