import { cn } from "@/utils/cn";
import { EMAIL, PHONE_DISPLAY, PHONE_TEL } from "@/utils/constants";
import Image from "next/image";
import Link from "next/link";
import { LuMail, LuMessageSquare, LuPhone, LuTruck } from "react-icons/lu";
import { AccountMenu } from "./account-menu";
import { RebuildCartLink } from "./cart-link";
import { CategoryNav } from "./category-nav";
import { HeaderAccountProvider } from "./header-account";
import { MobileHeaderSearch } from "./mobile-header-search";
import { MobileMenu } from "./mobile-menu";
import { SearchForm } from "./search-form";
import type { RebuildHeaderProps } from "./types";

/**
 * The site header: ink announcement bar (scrolls away) → sticky white header
 * (h-16 main row + mobile search row + h-12 category row) with pill search,
 * "Request quote", account dropdown and a ghost cart with an ink count badge.
 * Search is visible at every width: the pill on md+, a compact row below it on
 * phones and the same combobox inside the mobile drawer.
 *
 * The shell is synchronous and session-free so storefront pages can be cached:
 * the signed-in account is fetched client-side by `HeaderAccountProvider`
 * (`/api/account/me`) after paint.
 */
export const RebuildHeader = ({
  categories,
  className,
}: RebuildHeaderProps) => {
  return (
    <HeaderAccountProvider>
      {/* Ink announcement bar — scrolls away. */}
      <div className="bg-foreground text-background">
        <div className="mx-auto flex h-9 max-w-7xl items-center justify-between gap-6 px-4 text-xs sm:px-6 sm:text-sm">
          <p className="flex min-w-0 items-center gap-2">
            <LuTruck
              className="size-4 shrink-0 text-primary"
              aria-hidden="true"
            />
            <span className="font-medium">Free pickup in Toronto</span>
            <span className="hidden text-background/70 sm:inline">
              · Fast shipping across Canada &amp; USA
            </span>
          </p>
          <div className="flex items-center gap-4 text-background/80 sm:gap-5">
            <a
              href={`mailto:${EMAIL}`}
              className="flex items-center gap-1.5 hover:text-background"
            >
              <LuMail className="size-3.5" aria-hidden="true" />
              <span className="hidden md:inline">{EMAIL}</span>
              <span className="md:hidden">Email</span>
            </a>
            <a
              href={`tel:${PHONE_TEL}`}
              className="flex items-center gap-1.5 hover:text-background"
            >
              <LuPhone className="size-3.5" aria-hidden="true" />
              {PHONE_DISPLAY}
            </a>
          </div>
        </div>
      </div>

      {/* Sticky white header. */}
      <div
        className={cn("sticky top-0 z-50 border-b bg-background", className)}
      >
        <div className="mx-auto flex h-16 max-w-7xl items-center gap-3 px-4 sm:gap-6 sm:px-6">
          <MobileMenu categories={categories} className="lg:hidden" />
          <Link
            href="/"
            aria-label="Gemprint"
            prefetch={false}
            className="shrink-0"
          >
            <Image
              alt="Logo of Gemprint - experts in print"
              src="/images/gemprint-logo.svg"
              title="Gemprint"
              width={160}
              height={32}
              priority
              className="h-7 w-auto sm:h-8"
            />
          </Link>
          <SearchForm categories={categories} className="hidden md:block" />
          <div className="ml-auto flex items-center gap-1">
            <Link
              href="/contact-us"
              prefetch={false}
              className="hidden h-9 items-center gap-2 rounded-lg px-3 text-sm font-medium text-foreground hover:bg-muted lg:inline-flex"
            >
              <LuMessageSquare className="size-4" aria-hidden="true" />
              Request quote
            </Link>
            <AccountMenu />
            <RebuildCartLink />
          </div>
        </div>
        <MobileHeaderSearch categories={categories} />
        <CategoryNav categories={categories} />
      </div>
    </HeaderAccountProvider>
  );
};
