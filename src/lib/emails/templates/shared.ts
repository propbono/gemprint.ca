import { roundMoney } from "@/lib/checkout";

/**
 * Pure formatting/HTML helpers shared by the email templates.
 *
 * Everything here is plain TypeScript with inline styles only (no Tailwind,
 * no React): most email clients ignore <style> blocks beyond progressive
 * enhancement, so every visible rule is on the element itself.
 */

export const FONT_SANS =
  "'Ubuntu',-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
export const FONT_MONO = "'Ubuntu Mono',ui-monospace,'Courier New',monospace";

/** Brand palette (matches the storefront redesign tokens). */
export const COLORS = {
  ink: "#0e141c",
  body: "#3a434a",
  muted: "#55606a",
  border: "#dbe4e8",
  panel: "#f4f8fa",
  canvas: "#eef3f5",
  cyan: "#00aeef",
  link: "#0077a8",
  successBg: "#f1faf3",
  successBorder: "#cfe6d4",
  successText: "#2f6b3c",
  successBadge: "#3e8e4e",
  warningBg: "#fff4e0",
  warningText: "#8a4b00",
} as const;

/** Escape every interpolated value before it enters HTML. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Escape a URL for an `href="..."` attribute. */
export function escapeHref(url: string): string {
  return escapeHtml(url.trim());
}

function toFiniteNumber(value: number | null | undefined): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** Format a CAD amount as "$12.34" (missing/invalid values render as $0.00). */
export function formatCad(value: number | null | undefined): string {
  return `$${roundMoney(toFiniteNumber(value)).toFixed(2)}`;
}

function toDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** "December 22, 2026" in Toronto time (dates never drift by server TZ). */
export function formatOrderDate(value: string | null | undefined): string {
  const date = toDate(value);
  if (!date) return "";
  return date.toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "America/Toronto",
  });
}

/** "Dec 22, 2026" in Toronto time — the compact key-facts strip format. */
export function formatShortDate(value: string | null | undefined): string {
  const date = toDate(value);
  if (!date) return "";
  return date.toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "America/Toronto",
  });
}

/** An eyebrow/kicker paragraph (mono uppercase). */
export function eyebrowHtml(text: string): string {
  return `<p style="margin:0 0 8px 0;font-family:${FONT_MONO};font-size:12px;letter-spacing:0.12em;text-transform:uppercase;color:${COLORS.muted};">${escapeHtml(text)}</p>`;
}

/** A section heading inside the body. */
export function headingHtml(
  text: string,
  options: { size?: number; marginBottom?: number } = {}
): string {
  const size = options.size ?? 17;
  const mb = options.marginBottom ?? 10;
  return `<h2 style="margin:0 0 ${mb}px 0;font-family:${FONT_SANS};font-size:${size}px;font-weight:700;color:${COLORS.ink};">${escapeHtml(text)}</h2>`;
}

/** A table-cell primary button (bulletproof-ish: bgcolor + inline styles). */
export function buttonHtml(args: {
  href: string;
  label: string;
  marginBottom?: number;
}): string {
  const mb = args.marginBottom ?? 12;
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 ${mb}px 0;">
  <tr>
    <td class="btn" align="center" bgcolor="${COLORS.cyan}" style="border-radius:10px;">
      <a href="${escapeHref(args.href)}" style="display:inline-block;padding:14px 26px;font-family:${FONT_SANS};font-size:15px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:10px;">${escapeHtml(args.label)}</a>
    </td>
  </tr>
</table>`;
}

/** A bordered panel/box (used for next steps, key facts, etc). */
export function panelHtml(innerHtml: string, style = ""): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 24px 0;background-color:${COLORS.panel};border:1px solid ${COLORS.border};border-radius:10px;${style}">
  <tr>
    <td style="padding:18px 20px;">
      ${innerHtml}
    </td>
  </tr>
</table>`;
}

/** A body paragraph. */
export function paragraphHtml(
  html: string,
  options: { marginBottom?: number; size?: number } = {}
): string {
  const mb = options.marginBottom ?? 16;
  const size = options.size ?? 15;
  return `<p style="margin:0 0 ${mb}px 0;font-family:${FONT_SANS};font-size:${size}px;line-height:1.6;color:${COLORS.body};">${html}</p>`;
}

/** Strong ink emphasis (inline). */
export function strongHtml(text: string, mono = false): string {
  const font = mono ? `font-family:${FONT_MONO};` : "";
  return `<strong style="color:${COLORS.ink};${font}">${escapeHtml(text)}</strong>`;
}

/** A labelled key/value row for receipt-style detail tables. */
export function detailRow(args: {
  label: string;
  valueHtml: string;
  monoValue?: boolean;
  strongValue?: boolean;
  last?: boolean;
}): string {
  const borderBottom = args.last ? "border-bottom:1px solid #e6edf0;" : "";
  const valueFont = args.monoValue ? FONT_MONO : FONT_SANS;
  const valueWeight = args.strongValue ? "700" : "600";
  return `<tr>
  <td style="padding:11px 0;border-top:1px solid #e6edf0;font-family:${FONT_SANS};font-size:14px;color:${COLORS.muted};">${escapeHtml(args.label)}</td>
  <td align="right" style="padding:11px 0;border-top:1px solid #e6edf0;${borderBottom}font-family:${valueFont};font-size:14px;font-weight:${valueWeight};color:${COLORS.ink};">${args.valueHtml}</td>
</tr>`;
}
