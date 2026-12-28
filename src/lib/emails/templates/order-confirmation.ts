import { storedOptionLabels } from "@/lib/account-orders";
import {
  type PaymentMethodCopyInput,
  resolvePaymentMethodsSummary,
} from "@/lib/payments/copy";
import type { Address, Order, PrintFile, Product } from "@/payload-types";
import {
  ADDRESS as BUSINESS_ADDRESS,
  PHONE_DISPLAY,
  PHONE_TEL,
} from "@/utils/constants";
import type { BuiltEmail } from "../types";
import { BUSINESS_NAME, renderEmailLayout } from "./layout";
import {
  COLORS,
  FONT_MONO,
  FONT_SANS,
  buttonHtml,
  escapeHref,
  escapeHtml,
  formatCad,
  formatOrderDate,
  formatShortDate,
  headingHtml,
  panelHtml,
  paragraphHtml,
} from "./shared";

/**
 * Order confirmation — sent once for a site order right after checkout creates
 * it (manual admin orders never auto-send a confirmation).
 *
 * The view-model (`OrderConfirmationData`) keeps the builder a pure function:
 * the notifier assembles it from the Order doc, and tests assert on the
 * rendered HTML/text without touching Payload.
 */

export type OrderConfirmationItem = {
  name: string;
  detail?: string | null;
  artworkName?: string | null;
  amount: number;
};

export type OrderConfirmationData = {
  siteUrl: string;
  orderNumber: string;
  /** ISO timestamp (order.createdAt). */
  placedAt: string;
  recipientName?: string | null;
  paymentStatus: Order["paymentStatus"];
  items: OrderConfirmationItem[];
  subtotal: number;
  discount: number;
  shipping: number;
  tax: number;
  total: number;
  delivery: { label: string; lines: string[] } | null;
  websiteUrl: string;
  payUrl: string;
  accountUrl: string | null;
  /**
   * Customer-facing summary of the enabled payment rails, e.g. "card via
   * Stripe, PayPal, or Interac e-Transfer". `null` when the caller supplied an
   * explicit empty enabled-rail list (no online rail configured).
   */
  paymentMethodsSummary: string | null;
};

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

function artworkNameOf(printFile: unknown): string | null {
  if (printFile && typeof printFile === "object" && !Array.isArray(printFile)) {
    const displayName = (printFile as Partial<PrintFile>).displayName;
    if (typeof displayName === "string" && displayName.trim().length > 0) {
      return displayName.trim();
    }
  }
  return null;
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

function itemQuantity(item: Order["items"][number]): number {
  return finiteNumber(item.quantity) ?? 0;
}

function itemLineTotal(item: Order["items"][number], quantity: number): number {
  const lineTotal = finiteNumber(item.lineTotal);
  if (lineTotal !== undefined) return lineTotal;
  return (finiteNumber(item.unitPrice) ?? 0) * quantity;
}

/** Flatten the order's stored items (+ design-service fees) into email rows. */
export function orderConfirmationItems(
  order: Pick<Order, "items">
): OrderConfirmationItem[] {
  const rows: OrderConfirmationItem[] = [];
  for (const item of order.items ?? []) {
    const name = productNameOf(item.product);
    const quantity = itemQuantity(item);
    const detail = [
      ...storedOptionLabels(item.options),
      `Qty ${quantity}`,
    ].join(" \u00b7 ");
    rows.push({
      name,
      detail,
      artworkName: artworkNameOf(item.printFile),
      amount: itemLineTotal(item, quantity),
    });
    const designFee = finiteNumber(item.designFee) ?? 0;
    if (designFee > 0) {
      rows.push({
        name: "Design service",
        detail: `${name} \u2014 our team preps the file for print`,
        artworkName: null,
        amount: designFee,
      });
    }
  }
  return rows;
}

export function orderDeliveryOf(order: Pick<Order, "shippingAddress">): {
  label: string;
  lines: string[];
} | null {
  const raw = order.shippingAddress;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      label: "Pickup in Toronto",
      lines: [BUSINESS_ADDRESS],
    };
  }
  const addr = raw as Partial<Address>;
  const cityLine = [
    addr.city?.trim(),
    [addr.province?.trim(), addr.postalCode?.trim()]
      .filter((part): part is string => Boolean(part))
      .join(" "),
  ]
    .filter((part): part is string => Boolean(part))
    .join(", ");
  const lines = [
    addr.recipient?.trim(),
    addr.line1?.trim(),
    addr.line2?.trim(),
    cityLine,
    addr.country?.trim(),
  ].filter((line): line is string => Boolean(line && line.length > 0));
  if (lines.length === 0) {
    return {
      label: "Pickup in Toronto",
      lines: [BUSINESS_ADDRESS],
    };
  }
  return { label: "Shipping to", lines };
}

export function buildOrderConfirmationData(
  order: Order,
  ctx: {
    siteUrl: string;
    hasCustomerLogin: boolean;
    recipientName?: string | null;
    paymentMethods?: PaymentMethodCopyInput[];
  }
): OrderConfirmationData {
  const siteUrl = ctx.siteUrl.replace(/\/+$/, "");
  const orderNumber =
    (order.orderNumber ?? "").trim() || String(order.id ?? "");
  const totals = order.totals ?? {};
  const accountUrl =
    ctx.hasCustomerLogin && orderNumber
      ? `${siteUrl}/account/orders/${encodeURIComponent(orderNumber)}`
      : null;
  return {
    siteUrl,
    orderNumber,
    placedAt: order.createdAt ?? new Date().toISOString(),
    recipientName: ctx.recipientName ?? null,
    paymentStatus: order.paymentStatus ?? "unpaid",
    items: orderConfirmationItems(order),
    subtotal: typeof totals.subtotal === "number" ? totals.subtotal : 0,
    discount:
      typeof totals.discount === "number" && totals.discount > 0
        ? totals.discount
        : 0,
    shipping: typeof totals.shipping === "number" ? totals.shipping : 0,
    tax: typeof totals.tax === "number" ? totals.tax : 0,
    total: typeof totals.total === "number" ? totals.total : 0,
    delivery: orderDeliveryOf(order),
    websiteUrl: siteUrl,
    payUrl: `${siteUrl}/checkout/confirmation?order=${encodeURIComponent(orderNumber)}`,
    accountUrl,
    paymentMethodsSummary: resolvePaymentMethodsSummary(ctx.paymentMethods),
  };
}

function paymentChip(status: Order["paymentStatus"]): {
  label: string;
  bg: string;
  color: string;
} {
  switch (status) {
    case "paid":
      return {
        label: "Paid",
        bg: COLORS.successBadge,
        color: "#ffffff",
      };
    case "pending":
      return {
        label: "Payment pending",
        bg: COLORS.warningBg,
        color: COLORS.warningText,
      };
    case "failed":
      return {
        label: "Payment failed",
        bg: COLORS.warningBg,
        color: COLORS.warningText,
      };
    case "refunded":
      return { label: "Refunded", bg: COLORS.panel, color: COLORS.body };
    default:
      return {
        label: "Awaiting payment",
        bg: COLORS.warningBg,
        color: COLORS.warningText,
      };
  }
}

function itemsHtml(items: OrderConfirmationItem[]): string {
  if (items.length === 0) return "";
  const rows = items
    .map(
      (item) => `<tr>
  <td style="padding:14px 0;border-top:1px solid #e6edf0;vertical-align:top;">
    <p style="margin:0 0 4px 0;font-family:${FONT_SANS};font-size:15px;font-weight:700;color:${COLORS.ink};">${escapeHtml(item.name)}</p>
    ${item.detail ? `<p style="margin:0 0 2px 0;font-family:${FONT_SANS};font-size:13px;line-height:1.5;color:${COLORS.muted};">${escapeHtml(item.detail)}</p>` : ""}
    ${item.artworkName ? `<p style="margin:0;font-family:${FONT_SANS};font-size:12px;line-height:1.5;color:${COLORS.muted};">Artwork: ${escapeHtml(item.artworkName)}</p>` : ""}
  </td>
  <td width="110" align="right" style="padding:14px 0;border-top:1px solid #e6edf0;vertical-align:top;font-family:${FONT_MONO};font-size:15px;font-weight:700;color:${COLORS.ink};white-space:nowrap;">${escapeHtml(formatCad(item.amount))}</td>
</tr>`
    )
    .join("\n");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 8px 0;border-collapse:collapse;">
${rows}
</table>`;
}

function totalsHtml(data: OrderConfirmationData): string {
  const row = (label: string, amount: number) => `<tr>
  <td style="padding:6px 0;font-family:${FONT_SANS};font-size:14px;color:${COLORS.muted};">${escapeHtml(label)}</td>
  <td align="right" style="padding:6px 0;font-family:${FONT_MONO};font-size:14px;color:${COLORS.ink};white-space:nowrap;">${escapeHtml(formatCad(amount))}</td>
</tr>`;
  const discountRow =
    data.discount > 0
      ? `<tr>
  <td style="padding:6px 0;font-family:${FONT_SANS};font-size:14px;color:${COLORS.muted};">Discount</td>
  <td align="right" style="padding:6px 0;font-family:${FONT_MONO};font-size:14px;color:${COLORS.ink};white-space:nowrap;">-${escapeHtml(formatCad(data.discount))}</td>
</tr>`
      : "";
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 26px 0;border-collapse:collapse;">
${row("Subtotal", data.subtotal)}
${discountRow}
${row("Shipping", data.shipping)}
${row("HST (13%)", data.tax)}
<tr>
  <td style="padding:12px 0 0 0;border-top:2px solid ${COLORS.ink};font-family:${FONT_SANS};font-size:16px;font-weight:700;color:${COLORS.ink};">Total (CAD)</td>
  <td align="right" style="padding:12px 0 0 0;border-top:2px solid ${COLORS.ink};font-family:${FONT_MONO};font-size:18px;font-weight:700;color:${COLORS.ink};white-space:nowrap;">${escapeHtml(formatCad(data.total))}</td>
</tr>
</table>`;
}

function unpaidPaymentBody(summary: string | null): string {
  if (summary === null) {
    return "We'll follow up with payment instructions — your receipt is emailed the moment it clears.";
  }
  return `Pay by ${summary} — your receipt is emailed the moment it clears.`;
}

function nextStepsHtml(
  paid: boolean,
  paymentMethodsSummary: string | null
): string {
  const steps: Array<{ title: string; body: string }> = [
    paid
      ? {
          title: "Payment received.",
          body: "Thank you — your order is queued for production.",
        }
      : {
          title: "Complete payment.",
          body: unpaidPaymentBody(paymentMethodsSummary),
        },
    {
      title: "Artwork check.",
      body: "A real person reviews every file for bleed and resolution before printing.",
    },
    {
      title: "Print & ship.",
      body: "We email your tracking number as soon as it leaves the shop.",
    },
  ];
  const rows = steps
    .map(
      (step, index) => `<tr>
  <td width="26" valign="top" style="padding:0 0 ${index === steps.length - 1 ? 0 : 10}px 0;font-family:${FONT_MONO};font-size:13px;font-weight:700;color:${COLORS.cyan};">${index + 1}</td>
  <td valign="top" style="padding:0 0 ${index === steps.length - 1 ? 0 : 10}px 0;font-family:${FONT_SANS};font-size:14px;line-height:1.55;color:${COLORS.body};"><strong style="color:${COLORS.ink};">${escapeHtml(step.title)}</strong> ${escapeHtml(step.body)}</td>
</tr>`
    )
    .join("\n");
  return panelHtml(
    `${headingHtml("What happens next", { size: 16, marginBottom: 12 })}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
${rows}
</table>`
  );
}

export function buildOrderConfirmationEmail(
  data: OrderConfirmationData
): BuiltEmail {
  const orderNumber = data.orderNumber;
  const name = (data.recipientName ?? "").trim();
  const heading = name
    ? `Thanks, ${name} \u2014 we\u2019ve got your order.`
    : "Thanks \u2014 we\u2019ve got your order.";
  const placedLong = formatOrderDate(data.placedAt);
  const placedShort = formatShortDate(data.placedAt);
  const chip = paymentChip(data.paymentStatus);
  const paid = data.paymentStatus === "paid";
  const totalLabel = formatCad(data.total);

  const subject = `Order ${orderNumber} received \u2014 ${BUSINESS_NAME}`;
  const preheader = `We received order ${orderNumber} \u2014 total ${totalLabel}. Here is what happens next.`;

  const cta = paid
    ? data.accountUrl
      ? { href: data.accountUrl, label: "View your order" }
      : null
    : {
        href: data.payUrl,
        label: `Complete payment \u2014 ${totalLabel}`,
      };

  const bodyHtml = [
    paragraphHtml(
      `This is your confirmation that order ${`<strong style="color:${COLORS.ink};">${escapeHtml(orderNumber)}</strong>`} was received${placedLong ? ` on ${escapeHtml(placedLong)}` : ""}. A real person on our team will check your artwork before anything goes to press.`
    ),
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 24px 0;background-color:${COLORS.panel};border:1px solid ${COLORS.border};border-radius:10px;">
  <tr>
    <td class="stack" width="33%" style="padding:14px 16px;font-family:${FONT_SANS};">
      <p style="margin:0 0 3px 0;font-family:${FONT_MONO};font-size:10px;letter-spacing:0.12em;text-transform:uppercase;color:${COLORS.muted};">Order</p>
      <p style="margin:0;font-family:${FONT_MONO};font-size:16px;font-weight:700;color:${COLORS.ink};">${escapeHtml(orderNumber)}</p>
    </td>
    <td class="stack" width="33%" style="padding:14px 16px;font-family:${FONT_SANS};">
      <p style="margin:0 0 3px 0;font-family:${FONT_MONO};font-size:10px;letter-spacing:0.12em;text-transform:uppercase;color:${COLORS.muted};">Placed</p>
      <p style="margin:0;font-size:15px;font-weight:600;color:${COLORS.ink};">${escapeHtml(placedShort)}</p>
    </td>
    <td class="stack" width="34%" style="padding:14px 16px;font-family:${FONT_SANS};">
      <p style="margin:0 0 3px 0;font-family:${FONT_MONO};font-size:10px;letter-spacing:0.12em;text-transform:uppercase;color:${COLORS.muted};">Payment</p>
      <p style="margin:0;"><span style="display:inline-block;padding:3px 9px;border-radius:999px;background-color:${chip.bg};color:${chip.color};font-size:12px;font-weight:700;letter-spacing:0.02em;">${escapeHtml(chip.label)}</span></p>
    </td>
  </tr>
</table>`,
    headingHtml("Your order", { size: 17, marginBottom: 10 }),
    itemsHtml(data.items),
    totalsHtml(data),
    cta
      ? buttonHtml({ href: cta.href, label: cta.label, marginBottom: 10 })
      : "",
    data.accountUrl
      ? `<p style="margin:0 0 26px 0;font-family:${FONT_SANS};font-size:13px;line-height:1.6;color:${COLORS.muted};">Prefer to look later? <a href="${escapeHref(data.accountUrl)}" style="color:${COLORS.link};text-decoration:underline;">View this order in your account</a>.</p>`
      : `<p style="margin:0 0 26px 0;font-family:${FONT_SANS};font-size:13px;line-height:1.6;color:${COLORS.muted};">Keep this email for your records.</p>`,
    nextStepsHtml(paid, data.paymentMethodsSummary),
    data.delivery
      ? `${headingHtml(data.delivery.label, { size: 16, marginBottom: 8 })}
<p style="margin:0 0 24px 0;font-family:${FONT_SANS};font-size:14px;line-height:1.6;color:${COLORS.body};">
  ${data.delivery.lines.map((line) => escapeHtml(line)).join("<br />\n  ")}
</p>`
      : "",
    `<p style="margin:0 0 6px 0;font-family:${FONT_SANS};font-size:14px;line-height:1.6;color:${COLORS.body};">
  Something wrong with this order? Reply to this email or call us at <a href="tel:${escapeHref(PHONE_TEL)}" style="color:${COLORS.link};text-decoration:underline;">${escapeHtml(PHONE_DISPLAY)}</a> &mdash; have <strong style="color:${COLORS.ink};font-family:${FONT_MONO};">${escapeHtml(orderNumber)}</strong> handy.
</p>`,
  ]
    .filter(Boolean)
    .join("\n");

  const layout = renderEmailLayout({
    siteUrl: data.siteUrl,
    preheader,
    eyebrow: "Order confirmation",
    heading,
    bodyHtml,
    orderNumber,
    textBody: buildTextBody(data, {
      heading,
      placedLong,
      chipLabel: chip.label,
      cta,
    }),
  });

  return { subject, html: layout.html, text: layout.text };
}

function buildTextBody(
  data: OrderConfirmationData,
  ctx: {
    heading: string;
    placedLong: string;
    chipLabel: string;
    cta: { href: string; label: string } | null;
  }
): string {
  const lines: string[] = [];
  if (data.recipientName) lines.push(`Hi ${data.recipientName},`, "");
  lines.push(
    `This is your confirmation that order ${data.orderNumber} was received${ctx.placedLong ? ` on ${ctx.placedLong}` : ""}. A real person on our team will check your artwork before anything goes to press.`,
    "",
    `Order: ${data.orderNumber}`,
    `Placed: ${formatShortDate(data.placedAt)}`,
    `Payment: ${ctx.chipLabel}`,
    "",
    "Your order"
  );
  for (const item of data.items) {
    const detail = item.detail ? ` (${item.detail})` : "";
    lines.push(`- ${item.name}${detail}: ${formatCad(item.amount)}`);
    if (item.artworkName) lines.push(`  Artwork: ${item.artworkName}`);
  }
  lines.push(
    "",
    `Subtotal: ${formatCad(data.subtotal)}`,
    ...(data.discount > 0 ? [`Discount: -${formatCad(data.discount)}`] : []),
    `Shipping: ${formatCad(data.shipping)}`,
    `HST (13%): ${formatCad(data.tax)}`,
    `Total (CAD): ${formatCad(data.total)}`,
    ""
  );
  if (ctx.cta) lines.push(`${ctx.cta.label}: ${ctx.cta.href}`);
  if (data.accountUrl)
    lines.push(`View this order in your account: ${data.accountUrl}`);
  lines.push("", "What happens next");
  lines.push(
    data.paymentStatus === "paid"
      ? "1. Payment received — thank you, your order is queued for production."
      : data.paymentMethodsSummary === null
        ? "1. Complete payment — we'll follow up with payment instructions; your receipt is emailed the moment it clears."
        : `1. Complete payment — pay by ${data.paymentMethodsSummary}; your receipt is emailed the moment it clears.`,
    "2. Artwork check — a real person reviews every file for bleed and resolution.",
    "3. Print & ship — we email your tracking number as soon as it leaves the shop.",
    ""
  );
  if (data.delivery) {
    lines.push(data.delivery.label);
    lines.push(...data.delivery.lines);
    lines.push("");
  }
  lines.push(
    `Something wrong with this order? Reply to this email or call us at ${PHONE_DISPLAY} — have ${data.orderNumber} handy.`
  );
  return lines.join("\n");
}
