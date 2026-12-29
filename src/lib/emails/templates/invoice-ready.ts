import { interacReceiverEmail } from "@/lib/payments/interac-config";
import {
  type PaymentMethodCopyInput,
  paymentMethodCopyLabel,
} from "@/lib/payments/copy";
import { safeTrackingUrl } from "@/lib/tracking";
import type { Client, Order } from "@/payload-types";
import { PHONE_DISPLAY, PHONE_TEL } from "@/utils/constants";
import type { BuiltEmail } from "../types";
import { BUSINESS_NAME, renderEmailLayout } from "./layout";
import {
  type OrderConfirmationItem,
  orderConfirmationItems,
} from "./order-confirmation";
import { paymentMethodLabelForProvider } from "./payment-receipt";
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
 * Invoice-ready — sent once when a Wave invoice is created for an order
 * (`finalizeInvoice`), for site and manual orders alike, unless Wave itself
 * emailed the invoice.
 *
 * Two wording variants are selected at render time from the order's CURRENT
 * `paymentStatus`:
 * - unpaid → "Amount due" + the "How to pay" box (Interac e-Transfer details
 *   from the shared provider config, plus online-payment instructions for each
 *   enabled automatic rail).
 * - paid → a PAID badge, paid date + method label, amount, and no How-to-pay.
 *
 * Only the customer-readable `wavePdfUrl` (gated through `safeTrackingUrl` for
 * http/https) is ever passed in; the operator-only bearer `waveInvoiceUrl` is
 * never part of this view-model.
 */

export type InvoiceReadyData = {
  siteUrl: string;
  orderNumber: string;
  invoiceNumber: string;
  /** ISO timestamp the invoice was issued (`waveInvoicedAt`). */
  issuedAt: string;
  dueLabel: string;
  billTo: string | null;
  recipientName: string | null;
  items: OrderConfirmationItem[];
  subtotal: number;
  discount: number;
  shipping: number;
  tax: number;
  total: number;
  paid: boolean;
  paidAt: string | null;
  paidMethodLabel: string | null;
  /** Safe http(s) Wave PDF bearer link, or null. Never the view URL. */
  invoicePdfUrl: string | null;
  accountUrl: string | null;
  /** Checkout confirmation page (only when the client can sign in). */
  payUrl: string | null;
  interacEmail: string;
  interacAmountLabel: string;
  /**
   * Enabled payment rails in registry order, or `null` when the caller did not
   * supply the list (pure-template fallback: Interac e-Transfer + credit card).
   * An empty array means no online rail is currently enabled.
   */
  paymentMethods: PaymentMethodCopyInput[] | null;
};

type InvoicePaymentRail = { id: string; label: string };

const LEGACY_INVOICE_RAILS: InvoicePaymentRail[] = [
  { id: "interac", label: "Interac e-Transfer" },
  { id: "stripe", label: "Credit card" },
];

function invoiceRails(data: InvoiceReadyData): InvoicePaymentRail[] {
  if (data.paymentMethods === null) return LEGACY_INVOICE_RAILS;
  return data.paymentMethods.map((method) => ({
    id: method.id.trim().toLowerCase(),
    label: paymentMethodCopyLabel(method.id, method.label),
  }));
}

function stepLetter(index: number): string {
  return index < 26 ? String.fromCharCode(65 + index) : String(index + 1);
}

function nonEmpty(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function finiteNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function clientNameOf(client: Order["client"]): string | null {
  if (client && typeof client === "object" && !Array.isArray(client)) {
    return nonEmpty((client as Partial<Client>).name) ?? null;
  }
  return null;
}

export function buildInvoiceReadyData(
  order: Order,
  ctx: {
    siteUrl: string;
    hasCustomerLogin: boolean;
    recipientName?: string | null;
    billToName?: string | null;
    paymentMethods?: PaymentMethodCopyInput[];
  }
): InvoiceReadyData {
  const siteUrl = ctx.siteUrl.replace(/\/+$/, "");
  const orderNumber =
    nonEmpty(order.orderNumber) ?? String(order.id ?? "").trim();
  const invoiceNumber =
    nonEmpty(order.waveInvoiceNumber) ?? (orderNumber || "Invoice");
  const totals = order.totals ?? {};
  const total = finiteNumber(totals.total);
  const paid = order.paymentStatus === "paid";
  const issuedAt =
    nonEmpty(order.waveInvoicedAt) ??
    nonEmpty(order.createdAt) ??
    new Date().toISOString();
  const accountUrl =
    ctx.hasCustomerLogin && orderNumber
      ? `${siteUrl}/account/orders/${encodeURIComponent(orderNumber)}`
      : null;
  const payUrl =
    ctx.hasCustomerLogin && orderNumber
      ? `${siteUrl}/checkout/confirmation?order=${encodeURIComponent(orderNumber)}`
      : null;

  return {
    siteUrl,
    orderNumber,
    invoiceNumber,
    issuedAt,
    dueLabel: "Due on receipt",
    billTo:
      clientNameOf(order.client) ??
      nonEmpty(ctx.billToName) ??
      nonEmpty(ctx.recipientName),
    recipientName: nonEmpty(ctx.recipientName),
    items: orderConfirmationItems(order),
    subtotal: finiteNumber(totals.subtotal),
    discount:
      typeof totals.discount === "number" && totals.discount > 0
        ? totals.discount
        : 0,
    shipping: finiteNumber(totals.shipping),
    tax: finiteNumber(totals.tax),
    total,
    paid,
    paidAt: paid ? nonEmpty(order.paidAt) : null,
    paidMethodLabel: paid
      ? paymentMethodLabelForProvider(order.paymentProvider)
      : null,
    invoicePdfUrl: safeTrackingUrl(order.wavePdfUrl),
    accountUrl,
    payUrl,
    interacEmail: interacReceiverEmail(),
    interacAmountLabel: formatCad(total),
    paymentMethods:
      ctx.paymentMethods === undefined
        ? null
        : ctx.paymentMethods.map((method) => ({
            id: method.id,
            label: method.label ?? null,
          })),
  };
}

function summaryRowsHtml(data: InvoiceReadyData, issuedLong: string): string {
  const row = (label: string, valueHtml: string, first = false) => `<tr>
  <td style="padding:${first ? "10" : "7"}px 0 0 0;${first ? `border-top:1px solid ${COLORS.border};` : ""}font-family:${FONT_SANS};font-size:13px;color:${COLORS.muted};">${escapeHtml(label)}</td>
  <td align="right" style="padding:${first ? "10" : "7"}px 0 0 0;${first ? `border-top:1px solid ${COLORS.border};` : ""}font-family:${FONT_SANS};font-size:13px;font-weight:600;color:${COLORS.ink};">${valueHtml}</td>
</tr>`;

  const rows = [row("Issued", escapeHtml(issuedLong), true)];
  if (data.paid) {
    if (data.paidAt) {
      rows.push(row("Paid", escapeHtml(formatOrderDate(data.paidAt))));
    }
    rows.push(row("Method", escapeHtml(data.paidMethodLabel ?? "Payment")));
  } else {
    rows.push(row("Due", escapeHtml(data.dueLabel)));
  }
  rows.push(
    row(
      "Order",
      `<span style="font-family:${FONT_MONO};font-weight:700;">${escapeHtml(data.orderNumber)}</span>`
    )
  );
  if (data.billTo) {
    rows.push(row("Bill to", escapeHtml(data.billTo)));
  }
  return rows.join("\n");
}

function summaryCardHtml(data: InvoiceReadyData): string {
  const issuedLong = formatOrderDate(data.issuedAt);
  const amountLabel = data.paid ? "Amount paid" : "Amount due";
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 22px 0;background-color:${COLORS.panel};border:1px solid ${COLORS.border};border-radius:10px;border-collapse:separate;">
  <tr>
    <td class="stack" style="padding:18px 20px 6px 20px;">
      <p style="margin:0 0 3px 0;font-family:${FONT_MONO};font-size:10px;letter-spacing:0.12em;text-transform:uppercase;color:${COLORS.muted};">Invoice number</p>
      <p style="margin:0;font-family:${FONT_MONO};font-size:18px;font-weight:700;color:${COLORS.ink};">${escapeHtml(data.invoiceNumber)}</p>
    </td>
    <td class="stack" align="right" style="padding:18px 20px 6px 20px;">
      <p style="margin:0 0 3px 0;font-family:${FONT_MONO};font-size:10px;letter-spacing:0.12em;text-transform:uppercase;color:${COLORS.muted};">${escapeHtml(amountLabel)}</p>
      <p style="margin:0;font-family:${FONT_MONO};font-size:22px;font-weight:700;color:${COLORS.ink};">${escapeHtml(formatCad(data.total))} <span style="font-size:12px;font-weight:600;color:${COLORS.muted};">CAD</span></p>
    </td>
  </tr>
  <tr>
    <td colspan="2" style="padding:0 20px 16px 20px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
${summaryRowsHtml(data, issuedLong)}
      </table>
    </td>
  </tr>
</table>`;
}

function paidBadgeHtml(data: InvoiceReadyData): string {
  if (!data.paid) return "";
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 18px 0;background-color:${COLORS.successBg};border:1px solid ${COLORS.successBorder};border-radius:10px;">
  <tr>
    <td style="padding:14px 18px;font-family:${FONT_SANS};font-size:14px;font-weight:700;color:${COLORS.successText};">Paid in full${data.paidAt ? ` &mdash; ${escapeHtml(formatOrderDate(data.paidAt))}` : ""}${data.paidMethodLabel ? ` &middot; ${escapeHtml(data.paidMethodLabel)}` : ""}</td>
    <td align="right" style="padding:14px 18px;">
      <span style="display:inline-block;padding:5px 12px;border-radius:999px;background-color:${COLORS.successBadge};color:#ffffff;font-family:${FONT_SANS};font-size:12px;font-weight:700;letter-spacing:0.04em;">PAID</span>
    </td>
  </tr>
</table>`;
}

function itemsHtml(items: OrderConfirmationItem[]): string {
  if (items.length === 0) return "";
  const rows = items
    .map(
      (item) => `<tr>
  <td style="padding:8px 0;border-bottom:1px solid #e6edf0;font-family:${FONT_SANS};font-size:14px;color:${COLORS.ink};">${escapeHtml(item.name)}${item.detail ? ` &middot; ${escapeHtml(item.detail)}` : ""}</td>
  <td align="right" style="padding:8px 0;border-bottom:1px solid #e6edf0;font-family:${FONT_MONO};font-size:14px;color:${COLORS.ink};white-space:nowrap;">${escapeHtml(formatCad(item.amount))}</td>
</tr>`
    )
    .join("\n");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 24px 0;border-collapse:collapse;">
${rows}
</table>`;
}

function totalsHtml(data: InvoiceReadyData): string {
  const row = (label: string, amount: number, muted = true) => `<tr>
  <td style="padding:8px 0;font-family:${FONT_SANS};font-size:14px;color:${muted ? COLORS.muted : COLORS.ink};">${escapeHtml(label)}</td>
  <td align="right" style="padding:8px 0;font-family:${FONT_MONO};font-size:14px;color:${COLORS.ink};white-space:nowrap;">${escapeHtml(formatCad(amount))}</td>
</tr>`;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 24px 0;border-collapse:collapse;">
${
  data.discount > 0
    ? `<tr>
  <td style="padding:8px 0;font-family:${FONT_SANS};font-size:14px;color:${COLORS.muted};">Discount</td>
  <td align="right" style="padding:8px 0;font-family:${FONT_MONO};font-size:14px;color:${COLORS.ink};white-space:nowrap;">-${escapeHtml(formatCad(data.discount))}</td>
</tr>`
    : ""
}
${row("Shipping", data.shipping)}
${row("HST (13%)", data.tax)}
<tr>
  <td style="padding:12px 0 0 0;border-top:2px solid ${COLORS.ink};font-family:${FONT_SANS};font-size:16px;font-weight:700;color:${COLORS.ink};">Total (CAD)</td>
  <td align="right" style="padding:12px 0 0 0;border-top:2px solid ${COLORS.ink};font-family:${FONT_MONO};font-size:18px;font-weight:700;color:${COLORS.ink};white-space:nowrap;">${escapeHtml(formatCad(data.total))}</td>
</tr>
</table>`;
}

function phoneLinkHtml(): string {
  return `<a href="tel:${escapeHref(PHONE_TEL)}" style="color:${COLORS.link};text-decoration:underline;">${escapeHtml(PHONE_DISPLAY)}</a>`;
}

function payOnlineStepHtml(label: string, data: InvoiceReadyData): string {
  if (data.payUrl) {
    return `<strong style="color:${COLORS.ink};">${escapeHtml(label)}</strong> &mdash; <a href="${escapeHref(data.payUrl)}" style="color:${COLORS.link};text-decoration:underline;">pay online</a> from the order confirmation page.`;
  }
  return `<strong style="color:${COLORS.ink};">${escapeHtml(label)}</strong> &mdash; reply to this email or call ${phoneLinkHtml()} and we&rsquo;ll send a secure payment link.`;
}

function invoiceRailStepHtml(
  rail: InvoicePaymentRail,
  data: InvoiceReadyData
): string {
  if (rail.id === "interac") {
    return `<strong style="color:${COLORS.ink};">Interac e-Transfer</strong> ${escapeHtml(data.interacAmountLabel)} to <a href="mailto:${escapeHref(data.interacEmail)}" style="color:${COLORS.link};text-decoration:underline;">${escapeHtml(data.interacEmail)}</a>, with <strong style="color:${COLORS.ink};font-family:${FONT_MONO};">${escapeHtml(data.orderNumber)}</strong> in the message field. Auto-deposit is on &mdash; no security question needed.`;
  }
  return payOnlineStepHtml(rail.label, data);
}

function howToPayHtml(data: InvoiceReadyData): string {
  const rails = invoiceRails(data);
  const rows =
    rails.length === 0
      ? `<tr>
          <td style="padding:0;font-family:${FONT_SANS};font-size:14px;line-height:1.55;color:${COLORS.body};">
            Reply to this email or call ${phoneLinkHtml()} and we&rsquo;ll arrange payment.
          </td>
        </tr>`
      : rails
          .map(
            (rail, index) => `<tr>
          <td width="26" valign="top" style="padding:0 0 ${index === rails.length - 1 ? 0 : 10}px 0;font-family:${FONT_MONO};font-size:13px;font-weight:700;color:${COLORS.warningText};">${stepLetter(index)}</td>
          <td valign="top" style="padding:0 0 ${index === rails.length - 1 ? 0 : 10}px 0;font-family:${FONT_SANS};font-size:14px;line-height:1.55;color:${COLORS.body};">
            ${invoiceRailStepHtml(rail, data)}
          </td>
        </tr>`
          )
          .join("\n");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 24px 0;background-color:${COLORS.warningBg};border:1px solid #f0dfb9;border-radius:10px;">
  <tr>
    <td style="padding:18px 20px;">
      ${headingHtml("How to pay", { size: 16, marginBottom: 10 })}
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
        ${rows}
      </table>
    </td>
  </tr>
</table>`;
}

function invoiceCopy(
  data: InvoiceReadyData,
  totalLabel: string
): { heading: string; subject: string; preheader: string } {
  const { orderNumber, invoiceNumber, paid } = data;
  return {
    heading: paid
      ? `Your invoice for ${orderNumber} is paid in full.`
      : `Your invoice for ${orderNumber} is ready.`,
    subject: paid
      ? `Invoice ${invoiceNumber} paid \u2014 ${BUSINESS_NAME} order ${orderNumber}`
      : `Invoice ${invoiceNumber} \u2014 ${BUSINESS_NAME} order ${orderNumber}`,
    preheader: paid
      ? `Invoice ${invoiceNumber} for order ${orderNumber} is paid in full \u2014 ${totalLabel}.`
      : `Your invoice ${invoiceNumber} for order ${orderNumber} is ready \u2014 ${totalLabel} due on receipt.`,
  };
}

function introHtml(data: InvoiceReadyData, greeting: string): string {
  const invoiceRef = `<strong style="color:${COLORS.ink};font-family:${FONT_MONO};">${escapeHtml(data.invoiceNumber)}</strong>`;
  if (data.paid) {
    return `${greeting} &mdash; invoice ${invoiceRef} for your order ${escapeHtml(data.orderNumber)} is paid in full. Download the PDF below or view it anytime in your account.`;
  }
  return `${greeting} &mdash; we&rsquo;ve issued invoice ${invoiceRef} for your order. Download the PDF below or view it anytime in your account.`;
}

function secondaryHtml(data: InvoiceReadyData): string {
  if (data.accountUrl) {
    const label = data.paid
      ? "view this order in your account"
      : "pay &amp; view this order in your account";
    return `Or <a href="${escapeHref(data.accountUrl)}" style="color:${COLORS.link};text-decoration:underline;">${label}</a>.`;
  }
  if (data.payUrl && !data.paid) {
    return `Or <a href="${escapeHref(data.payUrl)}" style="color:${COLORS.link};text-decoration:underline;">pay &amp; view this order online</a>.`;
  }
  return data.paid
    ? "Keep this email as your paid invoice record."
    : "Keep this email &mdash; we&rsquo;ll send your receipt the moment payment clears.";
}

function supportHtml(data: InvoiceReadyData): string {
  const call = `call <a href="tel:${escapeHref(PHONE_TEL)}" style="color:${COLORS.link};text-decoration:underline;">${escapeHtml(PHONE_DISPLAY)}</a>.`;
  return data.paid
    ? `Questions about this invoice? Reply here or ${call}`
    : `Your receipt goes out the moment payment clears. Questions about this invoice? Reply here or ${call}`;
}

export function buildInvoiceReadyEmail(data: InvoiceReadyData): BuiltEmail {
  const totalLabel = formatCad(data.total);
  const copy = invoiceCopy(data, totalLabel);
  const name = (data.recipientName ?? "").trim();
  const greeting = name ? `Hi ${escapeHtml(name)}` : "Hi there";
  const cta = data.invoicePdfUrl
    ? buttonHtml({
        href: data.invoicePdfUrl,
        label: "Download invoice (PDF)",
        marginBottom: 10,
      })
    : "";

  const bodyHtml = [
    paragraphHtml(introHtml(data, greeting), { marginBottom: 22 }),
    paidBadgeHtml(data),
    summaryCardHtml(data),
    itemsHtml(data.items),
    totalsHtml(data),
    cta,
    `<p style="margin:0 0 26px 0;font-family:${FONT_SANS};font-size:13px;line-height:1.6;color:${COLORS.muted};">${secondaryHtml(data)}</p>`,
    data.paid ? "" : howToPayHtml(data),
    `<p style="margin:0 0 6px 0;font-family:${FONT_SANS};font-size:14px;line-height:1.6;color:${COLORS.body};">${supportHtml(data)}</p>`,
  ]
    .filter(Boolean)
    .join("\n");

  const layout = renderEmailLayout({
    siteUrl: data.siteUrl,
    preheader: copy.preheader,
    eyebrow: "Invoice ready",
    heading: copy.heading,
    bodyHtml,
    orderNumber: data.orderNumber,
    textBody: buildTextBody(data, {
      heading: copy.heading,
      greeting: name ? `Hi ${name}` : "Hi there",
    }),
  });

  return { subject: copy.subject, html: layout.html, text: layout.text };
}

function textPaymentLines(data: InvoiceReadyData): string[] {
  if (data.paid) {
    const lines = ["Status: Paid in full"];
    if (data.paidAt) lines.push(`Paid: ${formatOrderDate(data.paidAt)}`);
    if (data.paidMethodLabel) lines.push(`Method: ${data.paidMethodLabel}`);
    return lines;
  }
  return [`Due: ${data.dueLabel}`];
}

function textLinkLines(data: InvoiceReadyData): string[] {
  if (data.invoicePdfUrl) {
    return [`Download invoice (PDF): ${data.invoicePdfUrl}`];
  }
  return [];
}

function textAccountLines(data: InvoiceReadyData): string[] {
  if (data.accountUrl) {
    return [`View this order in your account: ${data.accountUrl}`];
  }
  if (data.payUrl && !data.paid) {
    return [`Pay & view this order online: ${data.payUrl}`];
  }
  return [];
}

function invoiceRailStepText(
  rail: InvoicePaymentRail,
  data: InvoiceReadyData
): string {
  if (rail.id === "interac") {
    return `Interac e-Transfer ${data.interacAmountLabel} to ${data.interacEmail}, with ${data.orderNumber} in the message field. Auto-deposit is on — no security question needed.`;
  }
  if (data.payUrl) {
    return `${rail.label} — pay online from the order confirmation page: ${data.payUrl}`;
  }
  return `${rail.label} — reply to this email or call ${PHONE_DISPLAY} and we'll send a secure payment link.`;
}

function textHowToPayLines(data: InvoiceReadyData): string[] {
  if (data.paid) return [];
  const rails = invoiceRails(data);
  if (rails.length === 0) {
    return [
      "",
      "How to pay",
      `Reply to this email or call ${PHONE_DISPLAY} and we'll arrange payment.`,
    ];
  }
  return [
    "",
    "How to pay",
    ...rails.map(
      (rail, index) =>
        `${stepLetter(index)}. ${invoiceRailStepText(rail, data)}`
    ),
  ];
}

function textSupportLine(data: InvoiceReadyData): string {
  return data.paid
    ? `Questions about this invoice? Reply here or call ${PHONE_DISPLAY}.`
    : `Your receipt goes out the moment payment clears. Questions about this invoice? Reply here or call ${PHONE_DISPLAY}.`;
}

function buildTextBody(
  data: InvoiceReadyData,
  ctx: { heading: string; greeting: string }
): string {
  const intro = data.paid
    ? `${ctx.greeting} — invoice ${data.invoiceNumber} for your order ${data.orderNumber} is paid in full.`
    : `${ctx.greeting} — we've issued invoice ${data.invoiceNumber} for your order ${data.orderNumber}.`;
  const lines = [
    intro,
    "",
    `Invoice: ${data.invoiceNumber}`,
    `${data.paid ? "Amount paid" : "Amount due"}: ${formatCad(data.total)} CAD`,
    `Issued: ${formatOrderDate(data.issuedAt)}`,
    ...textPaymentLines(data),
    `Order: ${data.orderNumber}`,
    ...(data.billTo ? [`Bill to: ${data.billTo}`] : []),
    "",
  ];
  for (const item of data.items) {
    const detail = item.detail ? ` · ${item.detail}` : "";
    lines.push(`- ${item.name}${detail}: ${formatCad(item.amount)}`);
  }
  lines.push(
    "",
    ...(data.discount > 0 ? [`Discount: -${formatCad(data.discount)}`] : []),
    `Shipping: ${formatCad(data.shipping)}`,
    `HST (13%): ${formatCad(data.tax)}`,
    `Total (CAD): ${formatCad(data.total)}`,
    "",
    ...textLinkLines(data),
    ...textAccountLines(data),
    ...textHowToPayLines(data),
    "",
    textSupportLine(data)
  );
  return lines.join("\n");
}
