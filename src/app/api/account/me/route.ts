import { getCurrentCustomer } from "@/lib/customer-auth";
import { NextResponse } from "next/server";

/**
 * The signed-in customer's display summary for the site header, read by the
 * client-side `HeaderAccountProvider` after paint.
 *
 * The header used to await `getCurrentCustomer()` during SSR, which reads the
 * session cookie and forced every storefront route to render per request
 * (`cache-control: no-store`, no CDN cache, no bfcache). Reading the session
 * here instead keeps the page shell cacheable; this endpoint is `no-store`.
 */
export const dynamic = "force-dynamic";

export async function GET() {
  const customer = await getCurrentCustomer();
  const account = customer
    ? {
        signedIn: true as const,
        name: customer.name ?? customer.email,
        email: customer.email,
      }
    : null;
  return NextResponse.json(
    { account },
    { headers: { "cache-control": "no-store" } }
  );
}
