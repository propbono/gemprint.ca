"use server";

import {
  CUSTOMER_AUTH_COOKIE_NAME,
  customerAuthCookieOptions,
} from "@/lib/customer-session";
import { cookies } from "next/headers";

// Kept zod-free: imported by the header on every route.
export async function logoutCustomer(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(CUSTOMER_AUTH_COOKIE_NAME, "", customerAuthCookieOptions(0));
}
