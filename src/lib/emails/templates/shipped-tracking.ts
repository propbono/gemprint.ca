import { safeTrackingUrl } from "@/lib/tracking";
import type { Order } from "@/payload-types";
import { PHONE_DISPLAY, PHONE_TEL } from "@/utils/constants";
import type { BuiltEmail } from "../types";
import { renderEmailLayout } from "./layout";
import {
  type OrderConfirmationItem,
  orderConfirmationItems,
  orderDeliveryOf,
} from "./order-confirmation";
import {
  COLORS,
  FONT_MONO,
  FONT_SANS,
  buttonHtml,
  escapeHref,
  escapeHtml,
  formatCad,
  formatOrderDate,
  headingHtml,
  paragraphHtml,
} from "./shared";

/**
 * Shipped-tracking — sent once on the guarded `jobStatus` transition into
 * `shipped` (`order-status-emails.ts`).
 *
 * The "Track shipment" button and copyable link are rendered ONLY when
 * `safeTrackingUrl(trackingUrl)` returns a safe http/https URL. Otherwise the
 * tracking number is shown as plain text and no untrusted URL reaches the
 * email. When carrier/number/url are all empty the tracking card is omitted
 * entirely but the email still goes out.
 */

export type ShippedTrackingData = {
  siteUrl: string;
  orderNumber: string;
  /** ISO timestamp of the ship transition (`updatedAt`). */
  shippedAt: string;
  recipientName: string | null;
  carrier: string | null;
  trackingNumber: string | null;
  /** Safe http(s) tracking link, or null. */
  trackingUrl: string | null;
  items: OrderConfirmationItem[];
  total: number;
  delivery: { label: string; lines: string[] } | null;
  accountUrl: string | null;
};

function nonEmpty(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function buildShippedTrackingData(
  order: Order,
  ctx: {
    siteUrl: string;
    hasCustomerLogin: boolean;
    recipientName?: string | null;
  }
): ShippedTrackingData {
  const siteUrl = ctx.siteUrl.replace(/\/+$/, "");
  const orderNumber =
    nonEmpty(order.orderNumber) ?? String(order.id ?? "").trim();
  const accountUrl =
    ctx.hasCustomerLogin && orderNumber
      ? `${siteUrl}/account/orders/${encodeURIComponent(orderNumber)}`
      : null;
  const total = order.totals?.total;
  return {
    siteUrl,
    orderNumber,
    shippedAt:
      nonEmpty(order.updatedAt) ??
      nonEmpty(order.createdAt) ??
      new Date().toISOString(),
    recipientName: nonEmpty(ctx.recipientName),
    carrier: nonEmpty(order.trackingCarrier),
    trackingNumber: nonEmpty(order.trackingNumber),
    trackingUrl: safeTrackingUrl(order.trackingUrl),
    items: orderConfirmationItems(order),
    total: typeof total === "number" && Number.isFinite(total) ? total : 0,
    delivery: orderDeliveryOf(order),
    accountUrl,
  };
}

function trackingCardHtml(data: ShippedTrackingData): string {
  if (!(data.carrier || data.trackingNumber || data.trackingUrl)) return "";
  const carrier = data.carrier ?? "\u2014";
  const trackingNumber = data.trackingNumber ?? "\u2014";
  const track = data.trackingUrl
    ? `${buttonHtml({ href: data.trackingUrl, label: "Track shipment", marginBottom: 0 })}
      <p style="margin:12px 0 0 0;font-family:${FONT_SANS};font-size:12px;line-height:1.6;color:${COLORS.muted};">
        Or copy this link into your browser:<br />
        <a href="${escapeHref(data.trackingUrl)}" style="color:${COLORS.link};text-decoration:underline;word-break:break-all;">${escapeHtml(data.trackingUrl)}</a>
      </p>`
    : `<p style="margin:0;font-family:${FONT_SANS};font-size:13px;line-height:1.6;color:${COLORS.muted};">Use the tracking number above on ${escapeHtml(data.carrier ?? "the carrier\u2019s")} website to follow your parcel.</p>`;

  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 22px 0;background-color:${COLORS.panel};border:1px solid ${COLORS.border};border-radius:10px;border-collapse:separate;">
  <tr>
    <td class="stack" style="padding:20px 20px 8px 20px;">
      <p style="margin:0 0 3px 0;font-family:${FONT_MONO};font-size:10px;letter-spacing:0.12em;text-transform:uppercase;color:${COLORS.muted};">Carrier</p>
      <p style="margin:0;font-family:${FONT_SANS};font-size:17px;font-weight:700;color:${COLORS.ink};">${escapeHtml(carrier)}</p>
    </td>
    <td class="stack" align="right" style="padding:20px 20px 8px 20px;">
      <p style="margin:0 0 3px 0;font-family:${FONT_MONO};font-size:10px;letter-spacing:0.12em;text-transform:uppercase;color:${COLORS.muted};">Tracking number</p>
      <p style="margin:0;font-family:${FONT_MONO};font-size:19px;font-weight:700;letter-spacing:0.02em;color:${COLORS.ink};">${escapeHtml(trackingNumber)}</p>
    </td>
  </tr>
  <tr>
    <td colspan="2" style="padding:14px 20px 20px 20px;">
      ${track}
    </td>
  </tr>
</table>`;
}

function itemsHtml(data: ShippedTrackingData): string {
  if (data.items.length === 0) return "";
  const rows = data.items
    .map(
      (item) => `<tr>
  <td style="padding:12px 0;border-top:1px solid #e6edf0;vertical-align:top;">
    <p style="margin:0 0 3px 0;font-family:${FONT_SANS};font-size:15px;font-weight:700;color:${COLORS.ink};">${escapeHtml(item.name)}</p>
    ${item.detail ? `<p style="margin:0;font-family:${FONT_SANS};font-size:13px;line-height:1.5;color:${COLORS.muted};">${escapeHtml(item.detail)}</p>` : ""}
  </td>
  <td width="100" align="right" style="padding:12px 0;border-top:1px solid #e6edf0;vertical-align:top;font-family:${FONT_MONO};font-size:13px;color:${COLORS.body};white-space:nowrap;">${escapeHtml(formatCad(item.amount))}</td>
</tr>`
    )
    .join("\n");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 8px 0;border-collapse:collapse;">
${rows}
</table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 24px 0;border-collapse:collapse;">
  <tr>
    <td style="padding:12px 0 0 0;border-top:2px solid ${COLORS.ink};font-family:${FONT_SANS};font-size:16px;font-weight:700;color:${COLORS.ink};">Total (CAD)</td>
    <td align="right" style="padding:12px 0 0 0;border-top:2px solid ${COLORS.ink};font-family:${FONT_MONO};font-size:18px;font-weight:700;color:${COLORS.ink};white-space:nowrap;">${escapeHtml(formatCad(data.total))}</td>
  </tr>
</table>`;
}

export function buildShippedTrackingEmail(
  data: ShippedTrackingData
): BuiltEmail {
  const orderNumber = data.orderNumber;
  const shippedLong = formatOrderDate(data.shippedAt);
  const heading = "Your order is on its way.";
  const subject = `Your order ${orderNumber} has shipped`;
  const trackingSummary = data.trackingNumber
    ? ` — ${data.carrier ? `${data.carrier} tracking ` : "tracking "}${data.trackingNumber}`
    : "";
  const preheader = `Order ${orderNumber} is on its way${trackingSummary}.`;

  const name = (data.recipientName ?? "").trim();
  const greeting = name ? `Hi ${escapeHtml(name)}` : "Hi there";
  const intro = `${greeting} &mdash; order <strong style="color:${COLORS.ink};">${escapeHtml(orderNumber)}</strong> left our Toronto shop${shippedLong ? ` on ${escapeHtml(shippedLong)}` : ""} and is heading to you.`;

  const accountNote = data.accountUrl
    ? `<p style="margin:0 0 24px 0;font-family:${FONT_SANS};font-size:14px;line-height:1.6;color:${COLORS.body};">You can also see this order, its invoice and tracking in <a href="${escapeHref(data.accountUrl)}" style="color:${COLORS.link};text-decoration:underline;">your Gemprint account</a>.</p>`
    : "";
  const trackingFallback = !(
    data.carrier ||
    data.trackingNumber ||
    data.trackingUrl
  )
    ? `<p style="margin:0 0 24px 0;font-family:${FONT_SANS};font-size:14px;line-height:1.6;color:${COLORS.body};">We don&rsquo;t have tracking details for this shipment yet &mdash; reply to this email and we&rsquo;ll help you track it down.</p>`
    : "";

  const deliveryHtml = data.delivery
    ? `${headingHtml(data.delivery.label, { size: 16, marginBottom: 8 })}
<p style="margin:0 0 24px 0;font-family:${FONT_SANS};font-size:14px;line-height:1.6;color:${COLORS.body};">
  ${data.delivery.lines.map((line) => escapeHtml(line)).join("<br />\n  ")}
</p>`
    : "";

  const bodyHtml = [
    paragraphHtml(intro, { marginBottom: 22 }),
    trackingCardHtml(data),
    trackingFallback,
    `<h2 style="margin:0 0 10px 0;font-family:${FONT_SANS};font-size:17px;font-weight:700;color:${COLORS.ink};">In this shipment</h2>`,
    itemsHtml(data),
    deliveryHtml,
    accountNote,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 24px 0;background-color:${COLORS.panel};border:1px solid ${COLORS.border};border-radius:10px;">
  <tr>
    <td style="padding:16px 20px;font-family:${FONT_SANS};font-size:14px;line-height:1.6;color:${COLORS.body};">
      <strong style="color:${COLORS.ink};">Delivery looks off?</strong> If the parcel hasn&rsquo;t arrived within a couple of days of the estimated date, reply to this email or call <a href="tel:${escapeHref(PHONE_TEL)}" style="color:${COLORS.link};text-decoration:underline;">${escapeHtml(PHONE_DISPLAY)}</a> and we&rsquo;ll chase it with the carrier.
    </td>
  </tr>
</table>`,
  ]
    .filter(Boolean)
    .join("\n");

  const layout = renderEmailLayout({
    siteUrl: data.siteUrl,
    preheader,
    eyebrow: "Order shipped",
    heading,
    bodyHtml,
    orderNumber,
    textBody: buildTextBody(data, { greeting }),
  });

  return { subject, html: layout.html, text: layout.text };
}

function buildTextBody(
  data: ShippedTrackingData,
  ctx: { greeting: string }
): string {
  const shippedLong = formatOrderDate(data.shippedAt);
  const lines = [
    `${ctx.greeting} — order ${data.orderNumber} left our Toronto shop${shippedLong ? ` on ${shippedLong}` : ""} and is heading to you.`,
    "",
  ];
  if (data.carrier || data.trackingNumber || data.trackingUrl) {
    lines.push(`Carrier: ${data.carrier ?? "—"}`);
    lines.push(`Tracking number: ${data.trackingNumber ?? "—"}`);
    if (data.trackingUrl) lines.push(`Track shipment: ${data.trackingUrl}`);
    lines.push("");
  } else {
    lines.push(
      "We don't have tracking details for this shipment yet — reply to this email and we'll help you track it down.",
      ""
    );
  }
  lines.push("In this shipment");
  for (const item of data.items) {
    const detail = item.detail ? ` (${item.detail})` : "";
    lines.push(`- ${item.name}${detail}: ${formatCad(item.amount)}`);
  }
  lines.push("", `Total (CAD): ${formatCad(data.total)}`, "");
  if (data.delivery) {
    lines.push(data.delivery.label);
    lines.push(...data.delivery.lines);
    lines.push("");
  }
  if (data.accountUrl) {
    lines.push(`View this order in your account: ${data.accountUrl}`, "");
  }
  lines.push(
    `Delivery looks off? If the parcel hasn't arrived within a couple of days of the estimated date, reply to this email or call ${PHONE_DISPLAY} and we'll chase it with the carrier.`
  );
  return lines.join("\n");
}
