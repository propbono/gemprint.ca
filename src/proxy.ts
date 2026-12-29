import { firstQueryValue } from "@/lib/query-params";
import { type NextRequest, NextResponse } from "next/server";

/**
 * Legacy search links: `/print-products?q=…` used to filter the browse page.
 * Search now lives on `/search`, so redirect the old URL there with the query
 * preserved (first value wins for repeated `q` params, never a 500).
 *
 * This runs in the proxy (formerly middleware) instead of the page so
 * `/print-products` no longer reads `searchParams` and stays cacheable
 * (`revalidate` in `src/app/(public)/layout.tsx`).
 */
export function proxy(request: NextRequest) {
  const q = firstQueryValue(request.nextUrl.searchParams.getAll("q")).trim();
  if (!q) return NextResponse.next();
  // Fresh URL: cloning `nextUrl` keeps the trailing slash on `/search`.
  const url = new URL("/search", request.nextUrl.origin);
  url.searchParams.set("q", q);
  return NextResponse.redirect(url, 307);
}

export const config = {
  // `skipTrailingSlashRedirect` is on, so match the trailing-slash URL too.
  matcher: ["/print-products", "/print-products/"],
};
