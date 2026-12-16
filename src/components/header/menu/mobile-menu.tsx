import { cn } from "@/utils/cn";
import Link from "next/link";
import { LuMenu } from "react-icons/lu";
import { Drawer, DrawerContent, DrawerTrigger } from "../../ui/drawer";
import type { MenuItemsProps } from "../types";

export const MobileMenu = ({ menuItems, path }: MenuItemsProps) => {
  return (
    <Drawer direction="right">
      <DrawerTrigger
        aria-label="Open menu"
        className="flex items-center rounded border px-2 py-2 text-primary hover:border-primary"
      >
        <LuMenu aria-hidden="true" />
      </DrawerTrigger>
      <DrawerContent>
        <div
          className={cn(
            "mt-10 flex flex-col items-center justify-center gap-4"
          )}
        >
          {menuItems?.map((menuItem) => {
            const isActive =
              menuItem.href === path ||
              (menuItem.href !== "/" && path.includes(menuItem.href));

            return (
              <Link
                href={menuItem.href}
                key={menuItem.href}
                className={cn(
                  "w-full border-b-2 border-primary-foreground px-6 py-4 text-xl font-bold transition  duration-500 ease-in-out hover:border-primary/50 hover:text-primary",
                  {
                    "border-primary/80 text-primary": isActive,
                  }
                )}
              >
                {menuItem.title}
              </Link>
            );
          })}
        </div>
      </DrawerContent>
    </Drawer>
  );
};
