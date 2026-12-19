import { cn } from "@/utils/cn";
import { LuSearch } from "react-icons/lu";

/**
 * Pill search. Submits a GET to `/print-products?q=…`, which filters the
 * catalogue server-side — the simplest honest wiring rather than a dead input.
 */
export function SearchForm({
  className,
  inputClassName,
}: {
  className?: string;
  inputClassName?: string;
}) {
  return (
    <form
      action="/print-products"
      method="get"
      className={cn("relative mx-auto w-full max-w-xl flex-1", className)}
    >
      <LuSearch
        className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden="true"
      />
      <input
        type="search"
        name="q"
        placeholder="Search business cards, flyers, signs…"
        aria-label="Search products"
        className={cn(
          "h-10 w-full rounded-full border-transparent bg-muted pl-10 pr-4 text-sm shadow-none outline-none placeholder:text-muted-foreground focus-visible:ring-1 focus-visible:ring-ring",
          inputClassName
        )}
      />
    </form>
  );
}
