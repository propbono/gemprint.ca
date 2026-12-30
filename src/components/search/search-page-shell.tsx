import { capQuery, truncateQuery } from "@/lib/search";
import type { ReactNode } from "react";

export function SearchPageShell({
  children,
  busy = false,
}: {
  children: ReactNode;
  busy?: boolean;
}) {
  return (
    <div
      aria-busy={busy || undefined}
      className="mx-auto flex max-w-5xl flex-col gap-7 px-4 py-8 md:px-6 md:py-10"
    >
      {children}
    </div>
  );
}

export function SearchPageHeader({
  query,
  children,
}: {
  query: string;
  children: ReactNode;
}) {
  const echoQuery = capQuery(query);
  const displayQuery = truncateQuery(echoQuery);
  const hasQuery = echoQuery.length > 0;
  return (
    <header className="flex flex-col gap-4">
      <p className="font-mono text-xs font-bold uppercase tracking-[0.16em] text-muted-foreground">
        Search Gemprint
      </p>
      <h1 className="text-balance text-3xl font-bold leading-[1.1] tracking-tight sm:text-4xl">
        {hasQuery ? (
          <>
            Search results for <span title={echoQuery}>“{displayQuery}”</span>
          </>
        ) : (
          "Search Gemprint products"
        )}
      </h1>
      {children}
    </header>
  );
}
