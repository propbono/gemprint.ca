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

import {
  renderEmailLayout,
  type EmailLayoutResult,
} from "./emails/templates/layout";
import {
  COLORS,
  FONT_SANS,
  buttonHtml,
  escapeHref,
  escapeHtml,
  paragraphHtml,
} from "./emails/templates/shared";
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

export type CustomerVerificationEmailArgs = {
  /** Public site origin, used for the hosted logo/brand links in the layout. */
  siteUrl: string;
  name?: string | null;
  email: string;
  verifyUrl: string;
};

/**
 * Renders the branded verification email through the shared customer-email
 * layout (`src/lib/emails/templates/layout.ts`) so the logo header, cyan bar,
 * palette and footer match every other Gemprint customer email. Both the HTML
 * and the plain-text alternative come from this one layout call so they can
 * never drift apart.
 */
function renderCustomerVerificationEmail(
  args: CustomerVerificationEmailArgs
): EmailLayoutResult {
  const name = (args.name ?? "").trim() || "there";
  const expiresIn = CUSTOMER_EMAIL_VERIFICATION_EXPIRATION_LABEL;
  const heading = "Verify your email";
  const preheader =
    "Confirm your email address to finish setting up your Gemprint account.";

  const introHtml = `Please confirm your email address (<strong style="color:${COLORS.ink};">${escapeHtml(args.email)}</strong>) to finish setting up your Gemprint account.`;

  const bodyHtml = [
    paragraphHtml(`Hi ${escapeHtml(name)},`, { marginBottom: 12 }),
    paragraphHtml(introHtml, { marginBottom: 22 }),
    buttonHtml({
      href: args.verifyUrl,
      label: "Verify email",
      marginBottom: 16,
    }),
    `<p style="margin:0 0 16px 0;font-family:${FONT_SANS};font-size:14px;line-height:1.6;color:${COLORS.body};">If the button does not work, copy and paste this link into your browser:<br /><a href="${escapeHref(args.verifyUrl)}" style="color:${COLORS.link};text-decoration:underline;word-break:break-all;">${escapeHtml(args.verifyUrl)}</a></p>`,
    paragraphHtml(
      `This link is valid for ${expiresIn} and can only be used once.`,
      { size: 14, marginBottom: 12 }
    ),
    paragraphHtml(
      "If you didn't create a Gemprint account, you can safely ignore this email.",
      { size: 14, marginBottom: 24 }
    ),
  ].join("\n");

  const textBody = [
    `Hi ${name},`,
    "",
    `Please confirm your email address (${args.email}) to finish setting up your Gemprint account.`,
    "",
    `Verify email: ${args.verifyUrl}`,
    "",
    `This link is valid for ${expiresIn} and can only be used once.`,
    "",
    "If you didn't create a Gemprint account, you can safely ignore this email.",
  ].join("\n");

  return renderEmailLayout({
    siteUrl: args.siteUrl,
    preheader,
    eyebrow: "Account verification",
    heading,
    bodyHtml,
    textBody,
  });
}

/** Branded verification email HTML (shared Gemprint email layout). */
export function buildCustomerVerificationEmail(
  args: CustomerVerificationEmailArgs
): string {
  return renderCustomerVerificationEmail(args).html;
}

/** Plain-text alternative from the same layout result as the HTML. */
export function buildCustomerVerificationText(
  args: CustomerVerificationEmailArgs
): string {
  return renderCustomerVerificationEmail(args).text;
}
