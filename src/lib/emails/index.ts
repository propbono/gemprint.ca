import { resolvePublicSiteUrl } from "@/lib/site-url";
import type { Order } from "@/payload-types";
import type { Payload } from "payload";
import {
  claimEmail,
  emailLogKey,
  markFailed,
  markSent,
  markSkipped,
} from "./email-log";
import { resolveOrderRecipient } from "./recipient";
import {
  orderEmailsEnabled,
  sanitizeEmailError,
  sendEmail,
} from "./resend-client";
import {
  buildInvoiceReadyData,
  buildInvoiceReadyEmail,
} from "./templates/invoice-ready";
import {
  buildOrderCancelledData,
  buildOrderCancelledEmail,
} from "./templates/order-cancelled";
import {
  buildOrderConfirmationData,
  buildOrderConfirmationEmail,
} from "./templates/order-confirmation";
import {
  buildPaymentReceiptData,
  buildPaymentReceiptEmail,
  paymentMethodLabelForProvider,
} from "./templates/payment-receipt";
import {
  buildShippedTrackingData,
  buildShippedTrackingEmail,
} from "./templates/shipped-tracking";
import type { EmailSendOutcome, EmailType, SendEmailResult } from "./types";

/**
 * Customer order emails — slice 2 public API.
 *
 * Builds on the email foundation (`email-log` claim-then-send + Resend sender
 * + shared brand layout) and ships all five customer emails:
 *
 * - `sendOrderConfirmation(payload, order)` — called by the storefront checkout
 *   right after a site order is created (manual admin orders never auto-send).
 * - `sendPaymentReceipt(payload, order, { methodLabel })` — called by
 *   `markOrderPaid` only on the real unpaid -> paid transition.
 * - `sendInvoiceReady(payload, order)` — called by Wave `finalizeInvoice` after
 *   the invoice fields are stored, unless Wave itself emailed the invoice.
 *   Unpaid/paid wording is chosen from the order's current `paymentStatus`.
 * - `sendOrderShipped(payload, order)` — called by the guarded `afterChange`
 *   hook on the `jobStatus -> shipped` transition.
 * - `sendOrderCancelled(payload, order)` — called by the same hook on the
 *   `jobStatus -> cancelled` transition.
 *
 * Every notifier is advisory: it resolves the recipient, builds the template,
 * claims the `email-log` row (a `skipped` row when there is no valid recipient
 * or order emails are disabled), sends through Resend with a short timeout, and
 * records the result. Everything is wrapped in try/catch — a notifier never
 * throws, so checkout, payment confirmation, invoice creation, webhook
 * responses and order status updates can never be failed by an email problem.
 *
 * Idempotency: the unique `email-log.key` (`order:<orderId>:<emailType>`) is
 * claimed BEFORE the send. A duplicate key returns `{ status: "duplicate" }`
 * and sends nothing. If the process dies mid-send the row stays `pending`
 * (deliberate at-most-once for automatic sends; operator resend is the
 * recovery path in a later slice).
 *
 * Escape hatch: pass `{ skip: true }` to suppress sends during migrations,
 * seeds and data backfills (`markOrderPaid` accepts the same flag as
 * `skipOrderEmails`).
 */

export type OrderEmailOptions = {
  /** Suppress this email entirely (migrations / seeds / backfills). */
  skip?: boolean;
};

export type PaymentReceiptOptions = OrderEmailOptions & {
  /** Override the provider-derived method label (e.g. "Credit card"). */
  methodLabel?: string;
};

export { emailLogKey, paymentMethodLabelForProvider };
export type { EmailSendOutcome, EmailType };
export type { SendEmailResult } from "./types";

type LogLevel = "info" | "warn";

function loggerOf(payload: unknown): {
  info?: (message: string) => void;
  warn?: (message: string) => void;
} | null {
  const logger = (payload as { logger?: unknown } | null)?.logger;
  if (!logger || typeof logger !== "object") return null;
  return logger as {
    info?: (message: string) => void;
    warn?: (message: string) => void;
  };
}

function log(payload: unknown, level: LogLevel, message: string): void {
  try {
    const logger = loggerOf(payload);
    const fn = logger?.[level];
    if (typeof fn === "function") fn.call(logger, message);
  } catch {
    // Logging must never break the caller.
  }
}

/** Re-fetch the order at depth 2 (products, print files, client, addresses). */
async function loadFullOrder(payload: Payload, order: Order): Promise<Order> {
  const id = (order as { id?: number | string } | null)?.id;
  if (id == null) return order;
  try {
    const full = await payload.findByID({
      collection: "orders",
      id,
      depth: 2,
      overrideAccess: true,
      disableErrors: true,
    });
    if (full) return full as Order;
  } catch {
    // Fall back to the caller-provided order shape.
  }
  return order;
}

async function bestEffort(
  payload: unknown,
  fn: () => Promise<void>
): Promise<void> {
  try {
    await fn();
  } catch (error) {
    log(
      payload,
      "warn",
      `[emails] could not record email-log update: ${sanitizeEmailError(error)}`
    );
  }
}

type PreparedEmail = {
  key: string;
  orderId: number | string;
  type: EmailType;
  recipient: string | null;
  subject: string;
  html: string;
  text: string;
};

async function deliver(
  payload: Payload,
  email: PreparedEmail,
  options: OrderEmailOptions = {}
): Promise<EmailSendOutcome> {
  if (options.skip) {
    log(payload, "info", `[emails] skipped ${email.key}: skipOrderEmails`);
    return { status: "skipped", reason: "skipOrderEmails" };
  }

  const preReason = !orderEmailsEnabled()
    ? "ORDER_EMAILS_ENABLED is off"
    : !email.recipient
      ? "no valid recipient email on file"
      : null;

  const claim = await claimEmail(payload, {
    key: email.key,
    order: email.orderId,
    type: email.type,
    recipient: email.recipient,
    subject: email.subject,
  });
  if (!claim.claimed) {
    log(payload, "info", `[emails] skipped ${email.key}: already claimed`);
    return { status: "duplicate" };
  }

  if (preReason) {
    await bestEffort(payload, () => markSkipped(payload, claim.id, preReason));
    log(payload, "warn", `[emails] skipped ${email.key}: ${preReason}`);
    return { status: "skipped", reason: preReason };
  }

  let result: SendEmailResult;
  try {
    result = await sendEmail({
      to: email.recipient as string,
      subject: email.subject,
      html: email.html,
      text: email.text,
    });
  } catch (error) {
    result = { ok: false, error: sanitizeEmailError(error) };
  }

  if (result.ok) {
    await bestEffort(payload, () =>
      markSent(payload, claim.id, result.providerId)
    );
    log(
      payload,
      "info",
      `[emails] sent ${email.key} resend=${result.providerId ?? "unknown"}`
    );
    return { status: "sent", providerId: result.providerId };
  }

  if (result.skipped) {
    await bestEffort(payload, () =>
      markSkipped(payload, claim.id, result.error)
    );
    log(payload, "warn", `[emails] skipped ${email.key}: ${result.error}`);
    return { status: "skipped", reason: result.error };
  }

  const error = sanitizeEmailError(result.error);
  await bestEffort(payload, () => markFailed(payload, claim.id, error));
  log(payload, "warn", `[emails] failed ${email.key}: ${error}`);
  return { status: "failed", error };
}

/**
 * Send the site-order confirmation. Never throws; returns the advisory outcome.
 */
export async function sendOrderConfirmation(
  payload: Payload,
  order: Order,
  options: OrderEmailOptions = {}
): Promise<EmailSendOutcome> {
  try {
    const full = await loadFullOrder(payload, order);
    const type: EmailType = "order-confirmation";
    const orderId = (full as { id?: number | string }).id ?? order.id;
    const key = emailLogKey(orderId, type);
    const recipient = await resolveOrderRecipient(payload, full).catch(
      () => null
    );
    const siteUrl = resolvePublicSiteUrl();
    const data = buildOrderConfirmationData(full, {
      siteUrl,
      hasCustomerLogin: recipient?.hasCustomerLogin ?? false,
      recipientName: recipient?.name ?? null,
    });
    const built = buildOrderConfirmationEmail(data);
    return await deliver(
      payload,
      {
        key,
        orderId,
        type,
        recipient: recipient?.email ?? null,
        subject: built.subject,
        html: built.html,
        text: built.text,
      },
      options
    );
  } catch (error) {
    const message = sanitizeEmailError(error);
    log(
      payload,
      "warn",
      `[emails] order-confirmation failed for order ${(order as { id?: unknown } | null)?.id ?? "?"}: ${message}`
    );
    return { status: "failed", error: message };
  }
}

/**
 * Send the payment receipt. Callers must only invoke this on the real
 * unpaid -> paid transition (never on idempotent repeats). Never throws.
 */
export async function sendPaymentReceipt(
  payload: Payload,
  order: Order,
  options: PaymentReceiptOptions = {}
): Promise<EmailSendOutcome> {
  try {
    const full = await loadFullOrder(payload, order);
    const type: EmailType = "payment-receipt";
    const orderId = (full as { id?: number | string }).id ?? order.id;
    const key = emailLogKey(orderId, type);
    const recipient = await resolveOrderRecipient(payload, full).catch(
      () => null
    );
    const siteUrl = resolvePublicSiteUrl();
    const data = buildPaymentReceiptData(full, {
      siteUrl,
      hasCustomerLogin: recipient?.hasCustomerLogin ?? false,
      methodLabel: options.methodLabel,
    });
    const built = buildPaymentReceiptEmail(data);
    return await deliver(
      payload,
      {
        key,
        orderId,
        type,
        recipient: recipient?.email ?? null,
        subject: built.subject,
        html: built.html,
        text: built.text,
      },
      options
    );
  } catch (error) {
    const message = sanitizeEmailError(error);
    log(
      payload,
      "warn",
      `[emails] payment-receipt failed for order ${(order as { id?: unknown } | null)?.id ?? "?"}: ${message}`
    );
    return { status: "failed", error: message };
  }
}

/**
 * Send the invoice-ready email (unpaid or paid variant selected from the
 * order's current paymentStatus). Callers skip this when Wave itself emailed
 * the invoice. Never throws.
 */
export async function sendInvoiceReady(
  payload: Payload,
  order: Order,
  options: OrderEmailOptions = {}
): Promise<EmailSendOutcome> {
  try {
    const full = await loadFullOrder(payload, order);
    const type: EmailType = "invoice-ready";
    const orderId = (full as { id?: number | string }).id ?? order.id;
    const key = emailLogKey(orderId, type);
    const recipient = await resolveOrderRecipient(payload, full).catch(
      () => null
    );
    const siteUrl = resolvePublicSiteUrl();
    const data = buildInvoiceReadyData(full, {
      siteUrl,
      hasCustomerLogin: recipient?.hasCustomerLogin ?? false,
      recipientName: recipient?.name ?? null,
    });
    const built = buildInvoiceReadyEmail(data);
    return await deliver(
      payload,
      {
        key,
        orderId,
        type,
        recipient: recipient?.email ?? null,
        subject: built.subject,
        html: built.html,
        text: built.text,
      },
      options
    );
  } catch (error) {
    const message = sanitizeEmailError(error);
    log(
      payload,
      "warn",
      `[emails] invoice-ready failed for order ${(order as { id?: unknown } | null)?.id ?? "?"}: ${message}`
    );
    return { status: "failed", error: message };
  }
}

/**
 * Send the shipped/tracking email. Callers must only invoke this on the
 * transition into `shipped`. Never throws.
 */
export async function sendOrderShipped(
  payload: Payload,
  order: Order,
  options: OrderEmailOptions = {}
): Promise<EmailSendOutcome> {
  try {
    const full = await loadFullOrder(payload, order);
    const type: EmailType = "shipped-tracking";
    const orderId = (full as { id?: number | string }).id ?? order.id;
    const key = emailLogKey(orderId, type);
    const recipient = await resolveOrderRecipient(payload, full).catch(
      () => null
    );
    const siteUrl = resolvePublicSiteUrl();
    const data = buildShippedTrackingData(full, {
      siteUrl,
      hasCustomerLogin: recipient?.hasCustomerLogin ?? false,
      recipientName: recipient?.name ?? null,
    });
    const built = buildShippedTrackingEmail(data);
    return await deliver(
      payload,
      {
        key,
        orderId,
        type,
        recipient: recipient?.email ?? null,
        subject: built.subject,
        html: built.html,
        text: built.text,
      },
      options
    );
  } catch (error) {
    const message = sanitizeEmailError(error);
    log(
      payload,
      "warn",
      `[emails] shipped-tracking failed for order ${(order as { id?: unknown } | null)?.id ?? "?"}: ${message}`
    );
    return { status: "failed", error: message };
  }
}

/**
 * Send the order-cancelled email (paid/refund vs unpaid/no-charge wording is
 * chosen from the order's paymentStatus). Callers must only invoke this on
 * the transition into `cancelled`. Never throws.
 */
export async function sendOrderCancelled(
  payload: Payload,
  order: Order,
  options: OrderEmailOptions = {}
): Promise<EmailSendOutcome> {
  try {
    const full = await loadFullOrder(payload, order);
    const type: EmailType = "order-cancelled";
    const orderId = (full as { id?: number | string }).id ?? order.id;
    const key = emailLogKey(orderId, type);
    const recipient = await resolveOrderRecipient(payload, full).catch(
      () => null
    );
    const siteUrl = resolvePublicSiteUrl();
    const data = buildOrderCancelledData(full, {
      siteUrl,
      hasCustomerLogin: recipient?.hasCustomerLogin ?? false,
      recipientName: recipient?.name ?? null,
    });
    const built = buildOrderCancelledEmail(data);
    return await deliver(
      payload,
      {
        key,
        orderId,
        type,
        recipient: recipient?.email ?? null,
        subject: built.subject,
        html: built.html,
        text: built.text,
      },
      options
    );
  } catch (error) {
    const message = sanitizeEmailError(error);
    log(
      payload,
      "warn",
      `[emails] order-cancelled failed for order ${(order as { id?: unknown } | null)?.id ?? "?"}: ${message}`
    );
    return { status: "failed", error: message };
  }
}
