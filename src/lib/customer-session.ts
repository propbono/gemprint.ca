/**
 * Storefront customer session cookie.
 *
 * Payload 3 signs every auth collection with the same `${cookiePrefix}-token`
 * cookie (`payload-token` by default), and `auth.cookies` cannot override the
 * cookie *name*. Customer login and admin login would therefore overwrite each
 * other's session. Customer sessions live in their own cookie instead; Payload
 * remains the token authority (the value is still a Payload-signed JWT).
 */

export const CUSTOMER_AUTH_COOKIE_NAME = "gemprint-customer-token";

/** Matches `Customers.auth.tokenExpiration` (14 days). */
export const CUSTOMER_AUTH_TOKEN_EXPIRATION_SECONDS = 60 * 60 * 24 * 14;

export function customerAuthCookieOptions(
  maxAge = CUSTOMER_AUTH_TOKEN_EXPIRATION_SECONDS
) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge,
  };
}
