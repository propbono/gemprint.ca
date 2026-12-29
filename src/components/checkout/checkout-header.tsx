import Image from "next/image";
import Link from "next/link";
import { LuChevronLeft, LuLock } from "react-icons/lu";

type CheckoutHeaderProps = {
  backHref?: string;
  backLabel?: string;
};

/**
 * The distraction-free checkout header: no site nav, just "Back to cart ·
 * logo · Secure checkout" per the rebuild design.
 */
export function CheckoutHeader({
  backHref = "/cart",
  backLabel = "Back to cart",
}: CheckoutHeaderProps) {
  return (
    <header className="border-b bg-background">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 md:px-6">
        <Link
          prefetch={false}
          href={backHref}
          className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <LuChevronLeft className="size-4" aria-hidden="true" />
          {backLabel}
        </Link>
        <Link
          prefetch={false}
          href="/"
          aria-label="Gemprint"
          className="shrink-0"
        >
          <Image
            src="/images/gemprint-logo.svg"
            alt="Gemprint"
            width={160}
            height={32}
            className="h-7 w-auto"
          />
        </Link>
        <p className="flex items-center gap-1.5 text-sm font-medium">
          <LuLock className="size-4 text-primary" aria-hidden="true" />
          Secure checkout
        </p>
      </div>
    </header>
  );
}
