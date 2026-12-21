import { isStorefrontEnabled } from "@/lib/storefront";
import type { FC, PropsWithChildren } from "react";
import { LuArrowDownCircle } from "react-icons/lu";

export const SectionHeader: FC<PropsWithChildren> = ({ children }) => {
  if (isStorefrontEnabled()) {
    return (
      <div className="mb-8 flex flex-col items-start text-left">{children}</div>
    );
  }
  return (
    <>
      <div className="mb-5 flex items-center justify-center text-primary">
        <LuArrowDownCircle size={32} />
      </div>
      <div className="mx-auto flex max-w-[58rem] flex-col items-center text-center">
        {children}
      </div>
    </>
  );
};
