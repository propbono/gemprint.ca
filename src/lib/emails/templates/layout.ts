import {
  ADDRESS as BUSINESS_ADDRESS,
  EMAIL as BUSINESS_EMAIL,
  PHONE_DISPLAY,
  PHONE_TEL,
} from "@/utils/constants";
import { COLORS, FONT_MONO, FONT_SANS, escapeHref, escapeHtml } from "./shared";

/**
 * Shared email shell: hidden preheader, 600px white card on the cool-grey
 * canvas, hosted PNG wordmark header, 3px cyan bar, body slot, and the
 * transactional footer (business details from `src/utils/constants.tsx`).
 *
 * Plain table layout + inline styles only, no SVG (many clients strip it) and
 * no webfont fetch — Ubuntu degrades to Arial/Helvetica where unavailable.
 * Every template emits both the HTML and the plain-text alternative from the
 * same view-model so they can never drift.
 */

export const EMAIL_LOGO_PATH = "/images/gemprint-logo-email.png";
export const EMAIL_LOGO_WIDTH = 170;
export const EMAIL_LOGO_HEIGHT = 30;
export const BUSINESS_NAME = "Gemprint";
export const SITE_DISPLAY = "gemprint.ca";

export function emailLogoUrl(siteUrl: string): string {
  return `${siteUrl.replace(/\/+$/, "")}${EMAIL_LOGO_PATH}`;
}

export type EmailLayoutInput = {
  siteUrl: string;
  /** Hidden preview text shown in inbox lists. */
  preheader: string;
  /** Mono uppercase kicker above the heading. */
  eyebrow: string;
  /** H1 heading. */
  heading: string;
  /** The per-email body HTML. */
  bodyHtml: string;
  /** The per-email plain-text body (already formatted, no HTML). */
  textBody: string;
  /** Included in the transactional footer notice when present. */
  orderNumber?: string | null;
};

export type EmailLayoutResult = { html: string; text: string };

const PREHEADER_PADDING = "&nbsp;&zwnj;".repeat(10);

export function renderEmailLayout(input: EmailLayoutInput): EmailLayoutResult {
  const siteUrl = input.siteUrl.replace(/\/+$/, "");
  const logoUrl = emailLogoUrl(siteUrl);
  const orderNumber = (input.orderNumber ?? "").trim();
  const transactionalLine = orderNumber
    ? `This is a transactional message about order ${orderNumber} that you placed with ${BUSINESS_NAME}.`
    : `This is a transactional message about your order with ${BUSINESS_NAME}.`;

  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="color-scheme" content="light only" />
    <meta name="supported-color-schemes" content="light only" />
    <title>${escapeHtml(input.heading)} | ${BUSINESS_NAME}</title>
    <style>
      /* Progressive enhancement only — everything critical is inline. */
      @media (max-width: 620px) {
        .wrap { width: 100% !important; }
        .px { padding-left: 20px !important; padding-right: 20px !important; }
        .stack { display: block !important; width: 100% !important; text-align: left !important; }
        .stack-right { text-align: left !important; padding-top: 4px !important; }
        .btn a { display: block !important; }
      }
    </style>
  </head>
  <body style="margin:0;padding:0;background-color:${COLORS.canvas};width:100%;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;">
    <div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;font-family:Helvetica,Arial,sans-serif;color:${COLORS.canvas};">
      ${escapeHtml(input.preheader)} ${PREHEADER_PADDING}
    </div>

    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:${COLORS.canvas};">
      <tr>
        <td align="center" style="padding:28px 12px;">

          <table role="presentation" class="wrap" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:600px;background-color:#ffffff;border:1px solid ${COLORS.border};border-radius:14px;overflow:hidden;">

            <!-- Header wordmark (hosted PNG, no SVG) -->
            <tr>
              <td class="px" style="padding:26px 32px 18px 32px;background-color:#ffffff;">
                <a href="${escapeHref(siteUrl)}" style="text-decoration:none;"><img src="${escapeHref(logoUrl)}" width="${EMAIL_LOGO_WIDTH}" height="${EMAIL_LOGO_HEIGHT}" alt="${BUSINESS_NAME}" style="display:block;border:0;outline:none;text-decoration:none;height:${EMAIL_LOGO_HEIGHT}px;width:${EMAIL_LOGO_WIDTH}px;" /></a>
              </td>
            </tr>
            <tr>
              <td style="padding:0;background-color:${COLORS.cyan};line-height:0;font-size:0;">&nbsp;</td>
            </tr>

            <!-- Body -->
            <tr>
              <td class="px" style="padding:30px 32px 8px 32px;">
                <p style="margin:0 0 8px 0;font-family:${FONT_MONO};font-size:12px;letter-spacing:0.12em;text-transform:uppercase;color:${COLORS.muted};">${escapeHtml(input.eyebrow)}</p>
                <h1 style="margin:0 0 14px 0;font-family:${FONT_SANS};font-size:26px;line-height:1.25;font-weight:700;color:${COLORS.ink};">${escapeHtml(input.heading)}</h1>
                ${input.bodyHtml}
              </td>
            </tr>

            <!-- Footer -->
            <tr>
              <td class="px" style="padding:22px 32px 26px 32px;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1px solid ${COLORS.border};">
                  <tr>
                    <td style="padding:18px 0 0 0;font-family:${FONT_SANS};font-size:12px;line-height:1.65;color:${COLORS.muted};">
                      <strong style="color:${COLORS.ink};">${BUSINESS_NAME}</strong> &middot; ${escapeHtml(BUSINESS_ADDRESS)}<br />
                      <a href="mailto:${escapeHref(BUSINESS_EMAIL)}" style="color:${COLORS.muted};text-decoration:underline;">${escapeHtml(BUSINESS_EMAIL)}</a> &middot; <a href="tel:${escapeHref(PHONE_TEL)}" style="color:${COLORS.muted};text-decoration:underline;">${escapeHtml(PHONE_DISPLAY)}</a> &middot; <a href="${escapeHref(siteUrl)}" style="color:${COLORS.muted};text-decoration:underline;">${SITE_DISPLAY}</a><br />
                      ${escapeHtml(transactionalLine)}
                    </td>
                  </tr>
                </table>
              </td>
            </tr>

          </table>

        </td>
      </tr>
    </table>
  </body>
</html>`;

  const text = [
    `${BUSINESS_NAME} — ${logoUrl}`,
    "",
    input.eyebrow.toUpperCase(),
    input.heading,
    "",
    input.textBody.trim(),
    "",
    "---",
    BUSINESS_NAME,
    BUSINESS_ADDRESS,
    `${BUSINESS_EMAIL} · ${PHONE_DISPLAY} · ${SITE_DISPLAY}`,
    transactionalLine,
    "",
  ].join("\n");

  return { html, text };
}
