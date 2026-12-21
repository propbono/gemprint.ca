import type { FC, PropsWithChildren } from "react";

/**
 * Rebuild-kit section header: left-aligned, no icon flourish — the heading and
 * subtitle only. Callers pass their own mono eyebrow above it when the section
 * calls for one.
 */
export const SectionHeader: FC<PropsWithChildren> = ({ children }) => {
  return (
    <div className="mb-8 flex flex-col items-start text-left">{children}</div>
  );
};
