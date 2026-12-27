/**
 * Customer email-verification helpers shared by the storefront signup action,
 * the verification/resend server actions and the verify-email UI.
 *
 * Unlike the password-reset flow (which uses Payload's own forgot-password
 * token), verification uses a custom token because Payload has no built-in
 * email-verification operation for auth collections. The token is a 256-bit
 * random value emailed to the customer, and only its SHA-256 hash is stored on
 * the `customers` row — the same claim-token primitives the artwork upload flow
 * already uses (`src/lib/upload-token.ts`). A leaked database therefore cannot
 * replay a verification link, the link's `email` binds the token to the
 * address, and confirming the address flips `emailVerified` so a replayed link
 * resolves idempotently (the hash is retained, not cleared).
 */

import { resolvePublicSiteUrl } from "./site-url";
import {
  generateClaimToken,
  hashClaimToken,
  verifyClaimToken,
} from "./upload-token";

export const VERIFY_EMAIL_PATH = "/account/verify-email";

/** How long a customer verification link stays valid. */
export const CUSTOMER_EMAIL_VERIFICATION_EXPIRATION_MS = 24 * 60 * 60 * 1000;
export const CUSTOMER_EMAIL_VERIFICATION_EXPIRATION_LABEL = "24 hours";

/** Neutral resend response so accounts cannot be enumerated. */
export const CUSTOMER_EMAIL_VERIFICATION_RESEND_NEUTRAL_MESSAGE =
  "If an account exists for that email and it still needs verifying, we've sent a new verification link.";

export const CUSTOMER_EMAIL_VERIFICATION_SUCCESS_MESSAGE =
  "Your email address is verified. You can now sign in and place orders.";

export const CUSTOMER_EMAIL_VERIFICATION_INVALID_TOKEN_MESSAGE =
  "This verification link is invalid, already used, or has expired. Please request a new one.";

export { resolvePublicSiteUrl };

/** 256-bit random token returned to the customer at signup/resend. */
export const generateEmailVerificationToken = generateClaimToken;

/** SHA-256 hex digest of a verification token — what gets stored on the row. */
export const hashEmailVerificationToken = hashClaimToken;

/** Constant-time comparison of a supplied token against the stored hash. */
export const verifyEmailVerificationToken = verifyClaimToken;

/** Builds `${siteUrl}/account/verify-email?token=…&email=…`. */
export function buildCustomerVerificationUrl(args: {
  siteUrl: string;
  token: string;
  email: string;
}): string {
  const base = args.siteUrl.trim().replace(/\/+$/, "");
  const params = new URLSearchParams({
    token: args.token,
    email: args.email,
  });
  return `${base}${VERIFY_EMAIL_PATH}?${params.toString()}`;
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
 * Branded plain-HTML verification email (matching the simple semantic style of
 * the password-reset template), with the link and its expiry called out.
 */
export function buildCustomerVerificationEmail(args: {
  name?: string | null;
  email: string;
  verifyUrl: string;
}): string {
  const safeName = escapeHtml((args.name ?? "").trim() || "there");
  const safeEmail = escapeHtml(args.email);
  const safeUrl = escapeHtml(args.verifyUrl);
  const expiresIn = CUSTOMER_EMAIL_VERIFICATION_EXPIRATION_LABEL;

  return `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:24px;background:#f6f6f6;font-family:Arial,Helvetica,sans-serif;color:#111827;">
    <div style="max-width:560px;margin:0 auto;padding:32px;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;">
      <p style="margin:0 0 16px;font-size:14px;font-weight:700;letter-spacing:0.04em;text-transform:uppercase;color:#6b7280;">Gemprint</p>
      <h1 style="margin:0 0 16px;font-size:22px;line-height:1.3;color:#111827;">Verify your email</h1>
      <p style="margin:0 0 12px;font-size:15px;line-height:1.6;">Hi ${safeName},</p>
      <p style="margin:0 0 12px;font-size:15px;line-height:1.6;">Please confirm your email address (${safeEmail}) to finish setting up your Gemprint account.</p>
      <p style="margin:0 0 20px;font-size:15px;line-height:1.6;">
        <a href="${safeUrl}" style="display:inline-block;padding:10px 18px;border-radius:8px;background:#111827;color:#ffffff;text-decoration:none;font-weight:600;">Verify email</a>
      </p>
      <p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:#374151;">If the button does not work, copy and paste this link into your browser:<br /><a href="${safeUrl}" style="color:#111827;">${safeUrl}</a></p>
      <p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:#374151;">This link is valid for ${expiresIn} and can only be used once.</p>
      <p style="margin:0;font-size:14px;line-height:1.6;color:#374151;">If you didn't create a Gemprint account, you can safely ignore this email.</p>
    </div>
  </body>
</html>`;
}

/** Plain-text fallback for the verification email. */
export function buildCustomerVerificationText(args: {
  name?: string | null;
  email: string;
  verifyUrl: string;
}): string {
  const name = (args.name ?? "").trim() || "there";
  return [
    `Hi ${name},`,
    "",
    `Please confirm your email address (${args.email}) to finish setting up your Gemprint account.`,
    "",
    `Open this link to verify: ${args.verifyUrl}`,
    "",
    `This link is valid for ${CUSTOMER_EMAIL_VERIFICATION_EXPIRATION_LABEL} and can only be used once.`,
    "",
    "If you didn't create a Gemprint account, you can safely ignore this email.",
  ].join("\n");
}
