import type { Order } from "@/payload-types";
import { PHONE_DISPLAY, PHONE_TEL } from "@/utils/constants";
import type { BuiltEmail } from "../types";
import { renderEmailLayout } from "./layout";
import {
  paymentMethodLabelForProvider,
  paymentReceiptItemsSummary,
} from "./payment-receipt";
import {
  COLORS,
  FONT_MONO,
  FONT_SANS,
  buttonHtml,
  escapeHref,
  escapeHtml,
  formatCad,
  formatOrderDate,
  paragraphHtml,
} from "./shared";

/**
 * Order-cancelled — sent once on the guarded `jobStatus` transition into
 * `cancelled`.
 *
 * Payment-aware wording: a paid order gets the refund paragraph (default
 * wording "full refund within 5–10 business days" plus a method note); an
 * unpaid order gets the no-charge wording with no refund promise.
 */

export type OrderCancelledData = {
  siteUrl: string;
  orderNumber: string;
  /** ISO timestamp the order was placed (`createdAt`). */
  placedAt: string;
  /** ISO timestamp the cancellation was recorded (`updatedAt`). */
  cancelledAt: string;
  recipientName: string | null;
  paid: boolean;
  refunded: boolean;
  paidAmount: number;
  paidAt: string | null;
  methodLabel: string | null;
  itemsSummary: string | null;
  total: number;
  accountUrl: string | null;
};

function nonEmpty(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function finiteNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

export function buildOrderCancelledData(
  order: Order,
  ctx: {
    siteUrl: string;
    hasCustomerLogin: boolean;
    recipientName?: string | null;
  }
): OrderCancelledData {
  const siteUrl = ctx.siteUrl.replace(/\/+$/, "");
  const orderNumber =
    nonEmpty(order.orderNumber) ?? String(order.id ?? "").trim();
  const accountUrl =
    ctx.hasCustomerLogin && orderNumber
      ? `${siteUrl}/account/orders/${encodeURIComponent(orderNumber)}`
      : null;
  const total = finiteNumber(order.totals?.total);
  const paid =
    order.paymentStatus === "paid" || order.paymentStatus === "refunded";
  const refunded = order.paymentStatus === "refunded";
  const paidAmount = finiteNumber(order.paymentGross) || total;
  return {
    siteUrl,
    orderNumber,
    placedAt:
      nonEmpty(order.createdAt) ??
      nonEmpty(order.updatedAt) ??
      new Date().toISOString(),
    cancelledAt:
      nonEmpty(order.updatedAt) ??
      nonEmpty(order.createdAt) ??
      new Date().toISOString(),
    recipientName: nonEmpty(ctx.recipientName),
    paid,
    refunded,
    paidAmount,
    paidAt: paid ? nonEmpty(order.paidAt) : null,
    methodLabel: paid
      ? paymentMethodLabelForProvider(order.paymentProvider)
      : null,
    itemsSummary:
      paymentReceiptItemsSummary(order) === "Order items"
        ? null
        : paymentReceiptItemsSummary(order),
    total,
    accountUrl,
  };
}

function paymentStateLabel(data: OrderCancelledData): string {
  if (data.refunded) {
    const amount = formatCad(data.paidAmount);
    return data.methodLabel
      ? `Refunded \u2014 ${data.methodLabel} (${amount})`
      : `Refunded (${amount})`;
  }
  if (!data.paid) return "Unpaid \u2014 no charge recorded";
  const amount = formatCad(data.paidAmount);
  return data.methodLabel
    ? `Paid \u2014 ${data.methodLabel} (${amount})`
    : `Paid (${amount})`;
}

function refundMethodNote(data: OrderCancelledData): string {
  const label = (data.methodLabel ?? "").toLowerCase();
  if (label.includes("interac")) {
    return "Interac e-Transfers are returned to the email address you sent from.";
  }
  if (label.includes("card") || label.includes("stripe")) {
    return "The refund goes back to the card you paid with.";
  }
  return "The refund goes back to your original payment method.";
}

function refundPanelHtml(data: OrderCancelledData): string {
  if (data.refunded) {
    const amountLabel = formatCad(data.paidAmount);
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 22px 0;background-color:${COLORS.successBg};border:1px solid ${COLORS.successBorder};border-radius:10px;">
  <tr>
    <td style="padding:18px 20px;">
      <h2 style="margin:0 0 8px 0;font-family:${FONT_SANS};font-size:16px;font-weight:700;color:${COLORS.ink};">Your refund</h2>
      <p style="margin:0;font-family:${FONT_SANS};font-size:14px;line-height:1.6;color:${COLORS.body};">
        The full <strong style="color:${COLORS.ink};">${escapeHtml(amountLabel)}</strong> has already been refunded. It typically appears within 5–10 business days. ${escapeHtml(refundMethodNote(data))}
      </p>
    </td>
  </tr>
</table>`;
  }
  if (data.paid) {
    const amountLabel = formatCad(data.paidAmount);
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 22px 0;background-color:${COLORS.successBg};border:1px solid ${COLORS.successBorder};border-radius:10px;">
  <tr>
    <td style="padding:18px 20px;">
      <h2 style="margin:0 0 8px 0;font-family:${FONT_SANS};font-size:16px;font-weight:700;color:${COLORS.ink};">Your refund</h2>
      <p style="margin:0;font-family:${FONT_SANS};font-size:14px;line-height:1.6;color:${COLORS.body};">
        We&rsquo;re returning the full <strong style="color:${COLORS.ink};">${escapeHtml(amountLabel)}</strong> you paid. Expect a full refund within 5–10 business days. ${escapeHtml(refundMethodNote(data))} We&rsquo;ll send a separate email the moment the refund is on its way.
      </p>
    </td>
  </tr>
</table>`;
  }
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 22px 0;background-color:${COLORS.panel};border:1px solid ${COLORS.border};border-radius:10px;">
  <tr>
    <td style="padding:18px 20px;">
      <h2 style="margin:0 0 8px 0;font-family:${FONT_SANS};font-size:16px;font-weight:700;color:${COLORS.ink};">Nothing was charged</h2>
      <p style="margin:0;font-family:${FONT_SANS};font-size:14px;line-height:1.6;color:${COLORS.body};">
        No payment was recorded on this order, so there is nothing to refund. If you&rsquo;ve already sent an e-Transfer, reply to this email and we&rsquo;ll return it or help sort it out.
      </p>
    </td>
  </tr>
</table>`;
}

function summaryCardHtml(data: OrderCancelledData): string {
  const row = (label: string, valueHtml: string, first = false) => `<tr>
  <td style="padding:${first ? "10" : "7"}px 0 0 0;${first ? `border-top:1px solid ${COLORS.border};` : ""}font-family:${FONT_SANS};font-size:13px;color:${COLORS.muted};">${escapeHtml(label)}</td>
  <td align="right" style="padding:${first ? "10" : "7"}px 0 0 0;${first ? `border-top:1px solid ${COLORS.border};` : ""}font-family:${FONT_SANS};font-size:13px;font-weight:600;color:${COLORS.ink};">${valueHtml}</td>
</tr>`;
  const rows = [
    row("Placed", escapeHtml(formatOrderDate(data.placedAt)), true),
    row("Cancelled", escapeHtml(formatOrderDate(data.cancelledAt))),
    row("Payment", escapeHtml(paymentStateLabel(data))),
  ];
  if (data.itemsSummary) {
    rows.push(row("Items", escapeHtml(data.itemsSummary)));
  }
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 22px 0;background-color:${COLORS.panel};border:1px solid ${COLORS.border};border-radius:10px;border-collapse:separate;">
  <tr>
    <td class="stack" style="padding:18px 20px 8px 20px;">
      <p style="margin:0 0 3px 0;font-family:${FONT_MONO};font-size:10px;letter-spacing:0.12em;text-transform:uppercase;color:${COLORS.muted};">Order</p>
      <p style="margin:0;font-family:${FONT_MONO};font-size:18px;font-weight:700;color:${COLORS.ink};">${escapeHtml(data.orderNumber)}</p>
    </td>
    <td class="stack" align="right" style="padding:18px 20px 8px 20px;">
      <p style="margin:0 0 3px 0;font-family:${FONT_MONO};font-size:10px;letter-spacing:0.12em;text-transform:uppercase;color:${COLORS.muted};">Order total</p>
      <p style="margin:0;font-family:${FONT_MONO};font-size:18px;font-weight:700;color:${COLORS.ink};">${escapeHtml(formatCad(data.total))} <span style="font-size:12px;font-weight:600;color:${COLORS.muted};">CAD</span></p>
    </td>
  </tr>
  <tr>
    <td colspan="2" style="padding:0 20px 16px 20px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
${rows.join("\n")}
      </table>
    </td>
  </tr>
</table>`;
}

export function buildOrderCancelledEmail(data: OrderCancelledData): BuiltEmail {
  const orderNumber = data.orderNumber;
  const heading = `Order ${orderNumber} has been cancelled.`;
  const subject = `Order ${orderNumber} has been cancelled`;
  const preheader = data.paid
    ? `Order ${orderNumber} has been cancelled. Here is what happens to your payment.`
    : `Order ${orderNumber} has been cancelled — no payment was recorded.`;

  const name = (data.recipientName ?? "").trim();
  const greeting = name ? `Hi ${escapeHtml(name)}` : "Hi there";
  const intro = data.paid
    ? `${greeting} &mdash; we&rsquo;ve cancelled order <strong style="color:${COLORS.ink};">${escapeHtml(orderNumber)}</strong>. Here&rsquo;s the summary and what happens next.`
    : `${greeting} &mdash; we&rsquo;ve cancelled order <strong style="color:${COLORS.ink};">${escapeHtml(orderNumber)}</strong> and no payment was recorded. Here&rsquo;s the summary and what happens next.`;

  const cta = data.accountUrl
    ? buttonHtml({
        href: data.accountUrl,
        label: "View order in your account",
        marginBottom: 12,
      })
    : "";

  const bodyHtml = [
    paragraphHtml(intro, { marginBottom: 22 }),
    summaryCardHtml(data),
    refundPanelHtml(data),
    `<p style="margin:0 0 12px 0;font-family:${FONT_SANS};font-size:14px;line-height:1.6;color:${COLORS.body};">
  <strong style="color:${COLORS.ink};">Need this job after all?</strong> We&rsquo;re happy to re-quote it if you still need it &mdash; just reply to this email.
</p>`,
    cta,
    `<p style="margin:0 0 26px 0;font-family:${FONT_SANS};font-size:13px;line-height:1.6;color:${COLORS.muted};">Want to re-order or fix the file? Just reply to this email.</p>`,
    `<p style="margin:0 0 6px 0;font-family:${FONT_SANS};font-size:14px;line-height:1.6;color:${COLORS.body};">Questions? Reply here or call <a href="tel:${escapeHref(PHONE_TEL)}" style="color:${COLORS.link};text-decoration:underline;">${escapeHtml(PHONE_DISPLAY)}</a> and have <strong style="color:${COLORS.ink};font-family:${FONT_MONO};">${escapeHtml(orderNumber)}</strong> handy.</p>`,
  ]
    .filter(Boolean)
    .join("\n");

  const layout = renderEmailLayout({
    siteUrl: data.siteUrl,
    preheader,
    eyebrow: "Order cancelled",
    heading,
    bodyHtml,
    orderNumber,
    textBody: buildTextBody(data, { greeting }),
  });

  return { subject, html: layout.html, text: layout.text };
}

function buildTextBody(
  data: OrderCancelledData,
  ctx: { greeting: string }
): string {
  const lines = [
    data.paid
      ? `${ctx.greeting} — we've cancelled order ${data.orderNumber}. Here's the summary and what happens next.`
      : `${ctx.greeting} — we've cancelled order ${data.orderNumber} and no payment was recorded. Here's the summary and what happens next.`,
    "",
    `Order: ${data.orderNumber}`,
    `Order total: ${formatCad(data.total)} CAD`,
    `Placed: ${formatOrderDate(data.placedAt)}`,
    `Cancelled: ${formatOrderDate(data.cancelledAt)}`,
    `Payment: ${paymentStateLabel(data)}`,
  ];
  if (data.itemsSummary) lines.push(`Items: ${data.itemsSummary}`);
  lines.push("");
  if (data.refunded) {
    lines.push(
      "Your refund",
      `The full ${formatCad(data.paidAmount)} has already been refunded. It typically appears within 5–10 business days. ${refundMethodNote(data)}`
    );
  } else if (data.paid) {
    lines.push(
      "Your refund",
      `We're returning the full ${formatCad(data.paidAmount)} you paid. Expect a full refund within 5–10 business days. ${refundMethodNote(data)} We'll send a separate email the moment the refund is on its way.`
    );
  } else {
    lines.push(
      "Nothing was charged",
      "No payment was recorded on this order, so there is nothing to refund. If you've already sent an e-Transfer, reply to this email and we'll return it or help sort it out."
    );
  }
  lines.push(
    "",
    "Need this job after all? We're happy to re-quote it if you still need it — just reply to this email.",
    ""
  );
  if (data.accountUrl) {
    lines.push(`View order in your account: ${data.accountUrl}`, "");
  }
  lines.push(
    "Want to re-order or fix the file? Just reply to this email.",
    "",
    `Questions? Reply here or call ${PHONE_DISPLAY} and have ${data.orderNumber} handy.`
  );
  return lines.join("\n");
}
