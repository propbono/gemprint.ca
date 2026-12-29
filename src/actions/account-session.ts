"use server";

import {
  CUSTOMER_AUTH_COOKIE_NAME,
  customerAuthCookieOptions,
} from "@/lib/customer-session";
import { cookies } from "next/headers";

/**
 * Customer sign-out server action, kept in its own zod-free module.
 *
 * The header (rendered on every storefront route) imports `logoutCustomer`
 * from a client component. Keeping it away from `src/actions/account.ts` —
 * whose module-scope zod schemas pull the ~31 KB zod runtime into the client
 * bundle — keeps zod out of the initial layout chunk. `account.ts` re-exports
 * this action for existing importers.
 *
 * Clears only the storefront customer cookie; the admin session is untouched.
 */
export async function logoutCustomer(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(CUSTOMER_AUTH_COOKIE_NAME, "", customerAuthCookieOptions(0));
}
