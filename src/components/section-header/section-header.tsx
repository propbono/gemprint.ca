import type { FC, PropsWithChildren } from "react";

export const SectionHeader: FC<PropsWithChildren> = ({ children }) => {
  return (
    <div className="mb-8 flex flex-col items-start text-left">{children}</div>
  );
};
