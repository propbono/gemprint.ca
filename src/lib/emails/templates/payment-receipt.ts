import { orderDetailHref } from "@/lib/account-orders";
import { roundMoney } from "@/lib/money";
import { safeTrackingUrl } from "@/lib/tracking";
import type { Order, Product } from "@/payload-types";
import { PHONE_DISPLAY, PHONE_TEL } from "@/utils/constants";
import type { BuiltEmail } from "../types";
import { BUSINESS_NAME, renderEmailLayout } from "./layout";
import {
  COLORS,
  FONT_MONO,
  FONT_SANS,
  buttonHtml,
  detailRow,
  escapeHref,
  escapeHtml,
  formatCad,
  formatOrderDate,
  headingHtml,
  panelHtml,
  paragraphHtml,
} from "./shared";

/**
 * Payment receipt — sent once when an order actually transitions to paid
 * (`markOrderPaid` with `alreadyPaid === false`). Idempotent repeats never send
 * another receipt (the early return + the `email-log` key both guard it).
 *
 * The invoice PDF link is rendered only when the order already carries a
 * `wavePdfUrl` (a customer-readable bearer link); the operator-only
 * `waveInvoiceUrl` is never passed to this template. When there is no PDF yet
 * the receipt links to the customer's account instead.
 */

export type PaymentReceiptData = {
  siteUrl: string;
  orderNumber: string;
  /** Real order `paidAt` only; `null` when the order has no valid timestamp. */
  paidAt: string | null;
  methodLabel: string;
  reference: string | null;
  amount: number;
  itemsSummary: string;
  invoiceNumber: string | null;
  invoicePdfUrl: string | null;
  accountUrl: string | null;
};

/**
 * A receipt is only sendable when the order carries a real positive payment
 * amount. When it does not, the builder returns this failure instead of a
 * receipt that would print "$0.00".
 */
export type PaymentReceiptDataResult =
  | { ok: true; data: PaymentReceiptData }
  | { ok: false; error: string };

export const PAYMENT_RECEIPT_MISSING_AMOUNT_ERROR =
  "order has no positive payment amount; payment receipt not sent";

/** Thrown by the email notifier when a receipt cannot be sendably built. */
export class PaymentReceiptDataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PaymentReceiptDataError";
  }
}

/** Customer-facing payment method label for a provider id. */
export function paymentMethodLabelForProvider(
  provider: string | null | undefined
): string {
  const id = (provider ?? "").trim().toLowerCase();
  if (id === "interac") return "Interac e-Transfer";
  if (id === "stripe") return "Credit card";
  if (id === "paypal") return "PayPal";
  if (id.length > 0) return provider?.trim() || "Payment";
  return "Payment";
}

function productNameOf(product: unknown): string {
  if (product && typeof product === "object" && !Array.isArray(product)) {
    const name = (product as Partial<Product>).name;
    if (typeof name === "string" && name.trim().length > 0) {
      return name.trim();
    }
  }
  if (typeof product === "number" || typeof product === "string") {
    return `Product #${product}`;
  }
  return "Item";
}

/** "Business Cards × 500 · Flyers × 250 · Design service" */
export function paymentReceiptItemsSummary(
  order: Pick<Order, "items">
): string {
  const parts: string[] = [];
  for (const item of order.items ?? []) {
    const name = productNameOf(item.product);
    const quantity =
      typeof item.quantity === "number" && Number.isFinite(item.quantity)
        ? item.quantity
        : 0;
    parts.push(`${name} \u00d7 ${quantity}`);
    if (
      typeof item.designFee === "number" &&
      Number.isFinite(item.designFee) &&
      item.designFee > 0
    ) {
      parts.push("Design service");
    }
  }
  return parts.length > 0 ? parts.join(" \u00b7 ") : "Order items";
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

function nonEmpty(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** A genuine positive amount that survives cent rounding. */
function positiveMoney(value: unknown): number | undefined {
  const amount = finiteNumber(value);
  if (amount === undefined) return undefined;
  return roundMoney(amount) > 0 ? amount : undefined;
}

/** Real order timestamp only — never substitutes `updatedAt` or build time. */
function validTimestamp(value: string | null | undefined): string | null {
  const raw = nonEmpty(value);
  if (!raw) return null;
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? null : raw;
}

/** Strip CR/LF (and Unicode line separators) so values stay one header line. */
export function singleLine(value: string): string {
  return value.replace(/[\r\n\u2028\u2029]+/g, " ").trim();
}

export function buildPaymentReceiptData(
  order: Order,
  ctx: {
    siteUrl: string;
    hasCustomerLogin: boolean;
    methodLabel?: string;
  }
): PaymentReceiptDataResult {
  const amount =
    positiveMoney(order.paymentGross) ?? positiveMoney(order.totals?.total);
  if (amount === undefined) {
    return { ok: false, error: PAYMENT_RECEIPT_MISSING_AMOUNT_ERROR };
  }
  const siteUrl = ctx.siteUrl.replace(/\/+$/, "");
  const orderNumber = singleLine(
    nonEmpty(order.orderNumber) ?? String(order.id ?? "")
  );
  const accountUrl =
    ctx.hasCustomerLogin && orderNumber
      ? `${siteUrl}${orderDetailHref(orderNumber)}`
      : null;
  return {
    ok: true,
    data: {
      siteUrl,
      orderNumber,
      paidAt: validTimestamp(order.paidAt),
      methodLabel:
        nonEmpty(ctx.methodLabel) ||
        paymentMethodLabelForProvider(order.paymentProvider),
      reference: nonEmpty(order.paymentReference) ?? (orderNumber || null),
      amount,
      itemsSummary: paymentReceiptItemsSummary(order),
      invoiceNumber: nonEmpty(order.waveInvoiceNumber),
      invoicePdfUrl: safeTrackingUrl(order.wavePdfUrl),
      accountUrl,
    },
  };
}

export function buildPaymentReceiptEmail(data: PaymentReceiptData): BuiltEmail {
  // Defence in depth: nothing in the subject/preheader may carry a newline.
  const orderNumber = singleLine(data.orderNumber);
  const paidLong = data.paidAt ? formatOrderDate(data.paidAt) : "";
  const amountLabel = formatCad(data.amount);
  const subject = singleLine(
    `Payment receipt \u2014 ${orderNumber} | ${BUSINESS_NAME}`
  );
  const preheader = singleLine(
    `Payment of ${amountLabel} received for order ${orderNumber}. Thank you!`
  );

  const cta = data.invoicePdfUrl
    ? { href: data.invoicePdfUrl, label: "Download invoice (PDF)" }
    : data.accountUrl
      ? { href: data.accountUrl, label: "View your order" }
      : null;

  const rows = [
    detailRow({
      label: "Order",
      valueHtml: escapeHtml(orderNumber),
      monoValue: true,
      strongValue: true,
    }),
    paidLong
      ? detailRow({
          label: "Date paid",
          valueHtml: escapeHtml(paidLong),
          strongValue: true,
        })
      : "",
    detailRow({
      label: "Method",
      valueHtml: escapeHtml(data.methodLabel),
      strongValue: true,
    }),
    data.reference
      ? detailRow({
          label: "Reference",
          valueHtml: escapeHtml(data.reference),
          monoValue: true,
        })
      : "",
    data.invoiceNumber
      ? detailRow({
          label: "Invoice",
          valueHtml: escapeHtml(data.invoiceNumber),
          monoValue: true,
        })
      : "",
    detailRow({
      label: "Items",
      valueHtml: escapeHtml(data.itemsSummary),
      strongValue: false,
      last: true,
    }),
  ]
    .filter(Boolean)
    .join("\n");

  const accountDisplay = data.accountUrl
    ? data.accountUrl.replace(/^https?:\/\//, "")
    : null;

  const noteHtml = data.accountUrl
    ? `Also available anytime at <a href="${escapeHref(data.accountUrl)}" style="color:${COLORS.link};text-decoration:underline;">${escapeHtml(accountDisplay ?? data.accountUrl)}</a>.`
    : "Keep this email as your receipt.";

  const nextStepsText = data.accountUrl
    ? `Our team finishes the artwork check and sends order ${escapeHtml(orderNumber)} to press. You\u2019ll get a shipping email with your tracking number as soon as it leaves the shop &mdash; you can also follow progress in <a href="${escapeHref(data.accountUrl)}" style="color:${COLORS.link};text-decoration:underline;">your account</a>.`
    : `Our team finishes the artwork check and sends order ${escapeHtml(orderNumber)} to press. You\u2019ll get a shipping email with your tracking number as soon as it leaves the shop.`;

  const bodyHtml = [
    paragraphHtml(
      `We\u2019ve received your payment for order ${`<strong style="color:${COLORS.ink};">${escapeHtml(orderNumber)}</strong>`}. Your order is now marked as paid and moves into production.`
    ),
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 22px 0;background-color:${COLORS.successBg};border:1px solid ${COLORS.successBorder};border-radius:10px;">
  <tr>
    <td class="stack" style="padding:18px 20px;">
      <p style="margin:0 0 4px 0;font-family:${FONT_MONO};font-size:10px;letter-spacing:0.12em;text-transform:uppercase;color:${COLORS.successText};">Amount paid</p>
      <p style="margin:0;font-family:${FONT_MONO};font-size:30px;font-weight:700;color:${COLORS.ink};">${escapeHtml(amountLabel)} <span style="font-size:14px;font-weight:600;color:${COLORS.muted};">CAD</span></p>
    </td>
    <td class="stack" align="right" style="padding:18px 20px;">
      <span style="display:inline-block;padding:5px 12px;border-radius:999px;background-color:${COLORS.successBadge};color:#ffffff;font-family:${FONT_SANS};font-size:12px;font-weight:700;letter-spacing:0.04em;">PAID</span>
    </td>
  </tr>
</table>`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 24px 0;border-collapse:collapse;">
${rows}
</table>`,
    cta
      ? buttonHtml({ href: cta.href, label: cta.label, marginBottom: 12 })
      : "",
    `<p style="margin:0 0 26px 0;font-family:${FONT_SANS};font-size:13px;line-height:1.6;color:${COLORS.muted};">${noteHtml}</p>`,
    panelHtml(
      `${headingHtml("What happens next", { size: 16, marginBottom: 8 })}
${paragraphHtml(nextStepsText, { marginBottom: 0, size: 14 })}`
    ),
    `<p style="margin:0 0 6px 0;font-family:${FONT_SANS};font-size:14px;line-height:1.6;color:${COLORS.body};">
  Keep this email as your receipt. Questions? Reply here or call <a href="tel:${escapeHref(PHONE_TEL)}" style="color:${COLORS.link};text-decoration:underline;">${escapeHtml(PHONE_DISPLAY)}</a>.
</p>`,
  ]
    .filter(Boolean)
    .join("\n");

  const layout = renderEmailLayout({
    siteUrl: data.siteUrl,
    preheader,
    eyebrow: "Payment receipt",
    heading: "Payment received \u2014 thank you.",
    bodyHtml,
    orderNumber,
    textBody: buildTextBody(data, { paidLong, amountLabel }),
  });

  return { subject, html: layout.html, text: layout.text };
}

function buildTextBody(
  data: PaymentReceiptData,
  ctx: { paidLong: string; amountLabel: string }
): string {
  const lines = [
    `We've received your payment for order ${data.orderNumber}. Your order is now marked as paid and moves into production.`,
    "",
    `Amount paid: ${ctx.amountLabel} CAD`,
    `Order: ${data.orderNumber}`,
  ];
  if (ctx.paidLong) lines.push(`Date paid: ${ctx.paidLong}`);
  lines.push(`Method: ${data.methodLabel}`);
  if (data.reference) lines.push(`Reference: ${data.reference}`);
  if (data.invoiceNumber) lines.push(`Invoice: ${data.invoiceNumber}`);
  lines.push(`Items: ${data.itemsSummary}`, "");
  if (data.invoicePdfUrl)
    lines.push(`Download invoice (PDF): ${data.invoicePdfUrl}`);
  if (data.accountUrl) lines.push(`View your order: ${data.accountUrl}`);
  if (!(data.invoicePdfUrl || data.accountUrl)) {
    lines.push("Keep this email as your receipt.");
  }
  lines.push(
    "",
    "What happens next",
    `Our team finishes the artwork check and sends order ${data.orderNumber} to press. You'll get a shipping email with your tracking number as soon as it leaves the shop.`,
    "",
    `Keep this email as your receipt. Questions? Reply here or call ${PHONE_DISPLAY}.`
  );
  return lines.join("\n");
}
