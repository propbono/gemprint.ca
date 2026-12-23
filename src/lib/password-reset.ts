/**
 * Customer password-reset helpers shared by the Payload `customers` collection
 * (the forgot-password email), the server actions and the storefront UI.
 *
 * Token generation, expiry and single use are Payload's own — this module only
 * builds the public reset link and the branded email HTML so the link points
 * at `/account/reset-password` instead of Payload's admin reset page.
 */

export const FORGOT_PASSWORD_PATH = "/account/forgot-password";
export const RESET_PASSWORD_PATH = "/account/reset-password";

/** How long a customer reset link stays valid (matches the collection auth config). */
export const CUSTOMER_PASSWORD_RESET_EXPIRATION_MS = 60 * 60 * 1000;
export const CUSTOMER_PASSWORD_RESET_EXPIRATION_LABEL = "1 hour";

/** Shown for both existing and unknown emails so accounts cannot be enumerated. */
export const CUSTOMER_PASSWORD_RESET_NEUTRAL_MESSAGE =
  "If an account exists for that email, we've sent a reset link.";

export const CUSTOMER_PASSWORD_RESET_SUCCESS_MESSAGE =
  "Your password has been reset. You can now sign in with your new password.";

export const CUSTOMER_PASSWORD_RESET_INVALID_TOKEN_MESSAGE =
  "This password reset link is invalid or has expired. Please request a new one.";

/**
 * The public site origin used for absolute links in customer emails.
 *
 * `PAYLOAD_SERVER_URL` is the documented absolute app URL (and already drives
 * Payload's own emails); `NEXT_PUBLIC_BASE_URL` is the canonical/OG fallback.
 * The trailing slash is stripped so URLs never contain a double slash.
 */
export function resolvePublicSiteUrl(
  env: Record<string, string | undefined> = process.env
): string {
  const raw =
    (env.PAYLOAD_SERVER_URL ?? "").trim() ||
    (env.NEXT_PUBLIC_BASE_URL ?? "").trim() ||
    "http://localhost:3000";
  return raw.replace(/\/+$/, "");
}

/** Builds `${siteUrl}/account/reset-password?token=…&email=…`. */
export function buildCustomerResetUrl(args: {
  siteUrl: string;
  token: string;
  email: string;
}): string {
  const base = args.siteUrl.trim().replace(/\/+$/, "");
  const params = new URLSearchParams({
    token: args.token,
    email: args.email,
  });
  return `${base}${RESET_PASSWORD_PATH}?${params.toString()}`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Branded plain-HTML reset email (matching the simple semantic style of the
 * contact-form template), with the link and its expiry called out.
 */
export function buildCustomerPasswordResetEmail(args: {
  name?: string | null;
  email: string;
  resetUrl: string;
}): string {
  const safeName = escapeHtml((args.name ?? "").trim() || "there");
  const safeEmail = escapeHtml(args.email);
  const safeUrl = escapeHtml(args.resetUrl);
  const expiresIn = CUSTOMER_PASSWORD_RESET_EXPIRATION_LABEL;

  return `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:24px;background:#f6f6f6;font-family:Arial,Helvetica,sans-serif;color:#111827;">
    <div style="max-width:560px;margin:0 auto;padding:32px;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;">
      <p style="margin:0 0 16px;font-size:14px;font-weight:700;letter-spacing:0.04em;text-transform:uppercase;color:#6b7280;">Gemprint</p>
      <h1 style="margin:0 0 16px;font-size:22px;line-height:1.3;color:#111827;">Reset your password</h1>
      <p style="margin:0 0 12px;font-size:15px;line-height:1.6;">Hi ${safeName},</p>
      <p style="margin:0 0 12px;font-size:15px;line-height:1.6;">We received a request to reset the password for your Gemprint account (${safeEmail}).</p>
      <p style="margin:0 0 20px;font-size:15px;line-height:1.6;">
        <a href="${safeUrl}" style="display:inline-block;padding:10px 18px;border-radius:8px;background:#111827;color:#ffffff;text-decoration:none;font-weight:600;">Reset your password</a>
      </p>
      <p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:#374151;">If the button does not work, copy and paste this link into your browser:<br /><a href="${safeUrl}" style="color:#111827;">${safeUrl}</a></p>
      <p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:#374151;">This link is valid for ${expiresIn} and can only be used once.</p>
      <p style="margin:0;font-size:14px;line-height:1.6;color:#374151;">If you didn't request a password reset, you can safely ignore this email — your password will stay the same.</p>
    </div>
  </body>
</html>`;
}

/** Builds the full email HTML from a Payload forgot-password token + user. */
export function buildCustomerPasswordResetEmailForToken(args: {
  token: string;
  email: string;
  name?: string | null;
  siteUrl?: string;
}): string {
  const resetUrl = buildCustomerResetUrl({
    siteUrl: args.siteUrl ?? resolvePublicSiteUrl(),
    token: args.token,
    email: args.email,
  });
  return buildCustomerPasswordResetEmail({
    name: args.name,
    email: args.email,
    resetUrl,
  });
}
