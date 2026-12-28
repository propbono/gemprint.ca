import { enabledPaymentMethods } from "@/lib/payments/enabled";
import { resolvePublicSiteUrl } from "@/lib/site-url";
import type { Order } from "@/payload-types";
import type { Payload, PayloadRequest } from "payload";
import {
  claimEmail,
  emailLogKey,
  isEmailLogWriteError,
  isUniqueViolation,
  markFailed,
  markSent,
  markSkipped,
  orderIdForRelation,
} from "./email-log";
import { resolveOrderRecipient } from "./recipient";
import {
  orderEmailDeliveryAddress,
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
  PaymentReceiptDataError,
  buildPaymentReceiptData,
  buildPaymentReceiptEmail,
  paymentMethodLabelForProvider,
} from "./templates/payment-receipt";
import {
  buildShippedTrackingData,
  buildShippedTrackingEmail,
} from "./templates/shipped-tracking";
import {
  type BuiltEmail,
  EMAIL_TYPES,
  EMAIL_TYPE_LABELS,
  type EmailSendOutcome,
  type EmailType,
  type SendEmailResult,
} from "./types";

/**
 * Customer order emails — public API (slices 2–3).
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
 * (deliberate at-most-once for automatic sends; `resendOrderEmail` below is
 * the explicit operator recovery path).
 *
 * Escape hatch: pass `{ skip: true }` to suppress sends during migrations,
 * seeds and data backfills (`markOrderPaid` accepts the same flag as
 * `skipOrderEmails`).
 */

export type OrderEmailOptions = {
  /** Suppress this email entirely (migrations / seeds / backfills). */
  skip?: boolean;
  /**
   * The caller's Payload request, when the notifier runs inside a hook.
   *
   * A collection `afterChange` hook runs inside the update's open transaction,
   * which holds a row lock on the order. Forwarding `req` makes every
   * `email-log` read/write (and the order/client lookups) join that same
   * transaction instead of opening a second connection, whose foreign-key
   * check on the locked order row would otherwise deadlock the request until
   * the function times out. See `email-log.ts`.
   */
  req?: Partial<PayloadRequest>;
};

export type PaymentReceiptOptions = OrderEmailOptions & {
  /** Override the provider-derived method label (e.g. "Credit card"). */
  methodLabel?: string;
};

export { emailLogKey, paymentMethodLabelForProvider };
export {
  EMAIL_TYPE_LABELS,
  EMAIL_TYPE_SELECT_OPTIONS,
  EMAIL_TYPES,
  ORDER_EMAIL_TYPE_DEFS,
} from "./types";
export type { EmailSendOutcome, EmailType };
export type { SendEmailResult } from "./types";

export function isEmailType(value: unknown): value is EmailType {
  return typeof value === "string" && (EMAIL_TYPES as string[]).includes(value);
}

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
async function loadFullOrder(
  payload: Payload,
  order: Order,
  req?: Partial<PayloadRequest>
): Promise<Order> {
  const id = (order as { id?: number | string } | null)?.id;
  if (id == null) return order;
  try {
    const full = await payload.findByID({
      collection: "orders",
      id,
      depth: 2,
      overrideAccess: true,
      disableErrors: true,
      ...(req ? { req } : {}),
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
    if (isEmailLogWriteError(error)) throw error;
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

  const req = options.req;

  const claim = await claimEmail(
    payload,
    {
      key: email.key,
      order: email.orderId,
      type: email.type,
      recipient: email.recipient,
      subject: email.subject,
    },
    req
  );
  if (!claim.claimed) {
    log(payload, "info", `[emails] skipped ${email.key}: already claimed`);
    return { status: "duplicate" };
  }

  if (preReason) {
    await bestEffort(payload, () =>
      markSkipped(payload, claim.id, preReason, req)
    );
    log(payload, "warn", `[emails] skipped ${email.key}: ${preReason}`);
    return { status: "skipped", reason: preReason };
  }

  let result: SendEmailResult;
  try {
    // `email.recipient` stays the intended customer on the email-log row; the
    // actual delivery address swaps in `ORDER_EMAIL_REDIRECT_TO` when set.
    result = await sendEmail({
      to: orderEmailDeliveryAddress(email.recipient as string),
      subject: email.subject,
      html: email.html,
      text: email.text,
    });
  } catch (error) {
    result = { ok: false, error: sanitizeEmailError(error) };
  }

  if (result.ok) {
    await bestEffort(payload, () =>
      markSent(payload, claim.id, result.providerId, req)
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
      markSkipped(payload, claim.id, result.error, req)
    );
    log(payload, "warn", `[emails] skipped ${email.key}: ${result.error}`);
    return { status: "skipped", reason: result.error };
  }

  const error = sanitizeEmailError(result.error);
  await bestEffort(payload, () => markFailed(payload, claim.id, error, req));
  log(payload, "warn", `[emails] failed ${email.key}: ${error}`);
  return { status: "failed", error };
}

type PrepareOptions = {
  methodLabel?: string;
  req?: Partial<PayloadRequest>;
};

async function prepareEmail(
  payload: Payload,
  order: Order,
  type: EmailType,
  options: PrepareOptions = {}
): Promise<{ email: PreparedEmail; recipient: string | null }> {
  const full = await loadFullOrder(payload, order, options.req);
  const orderId = (full as { id?: number | string }).id ?? order.id;
  const key = emailLogKey(orderId, type);
  const recipient = await resolveOrderRecipient(
    payload,
    full,
    options.req
  ).catch(() => null);
  const siteUrl = resolvePublicSiteUrl();
  const hasCustomerLogin = recipient?.hasCustomerLogin ?? false;
  const recipientName = recipient?.name ?? null;
  // Enabled payment rails drive the customer-facing payment copy so a rail
  // (e.g. PayPal) is only advertised when it is actually configured.
  const paymentMethods = enabledPaymentMethods();

  let built: BuiltEmail;
  switch (type) {
    case "order-confirmation":
      built = buildOrderConfirmationEmail(
        buildOrderConfirmationData(full, {
          siteUrl,
          hasCustomerLogin,
          recipientName,
          paymentMethods,
        })
      );
      break;
    case "payment-receipt": {
      const receipt = buildPaymentReceiptData(full, {
        siteUrl,
        hasCustomerLogin,
        methodLabel: options.methodLabel,
      });
      if (!receipt.ok) {
        // Never send a receipt with a fabricated $0.00 amount.
        throw new PaymentReceiptDataError(receipt.error);
      }
      built = buildPaymentReceiptEmail(receipt.data);
      break;
    }
    case "invoice-ready":
      built = buildInvoiceReadyEmail(
        buildInvoiceReadyData(full, {
          siteUrl,
          hasCustomerLogin,
          recipientName,
          paymentMethods,
        })
      );
      break;
    case "shipped-tracking":
      built = buildShippedTrackingEmail(
        buildShippedTrackingData(full, {
          siteUrl,
          hasCustomerLogin,
          recipientName,
        })
      );
      break;
    case "order-cancelled":
      built = buildOrderCancelledEmail(
        buildOrderCancelledData(full, {
          siteUrl,
          hasCustomerLogin,
          recipientName,
        })
      );
      break;
    default:
      throw new Error(`Unknown order email type: ${String(type)}`);
  }

  return {
    recipient: recipient?.email ?? null,
    email: {
      key,
      orderId,
      type,
      recipient: recipient?.email ?? null,
      subject: built.subject,
      html: built.html,
      text: built.text,
    },
  };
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
    const { email } = await prepareEmail(payload, order, "order-confirmation", {
      req: options.req,
    });
    return await deliver(payload, email, options);
  } catch (error) {
    if (isEmailLogWriteError(error)) throw error;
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
    const { email } = await prepareEmail(payload, order, "payment-receipt", {
      methodLabel: options.methodLabel,
      req: options.req,
    });
    return await deliver(payload, email, options);
  } catch (error) {
    if (isEmailLogWriteError(error)) throw error;
    const message = sanitizeEmailError(error);
    const orderId = (order as { id?: unknown } | null)?.id ?? "?";
    if (error instanceof PaymentReceiptDataError) {
      log(
        payload,
        "warn",
        `[emails] skipped payment-receipt for order ${orderId}: ${message}`
      );
      return { status: "skipped", reason: message };
    }
    log(
      payload,
      "warn",
      `[emails] payment-receipt failed for order ${orderId}: ${message}`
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
    const { email } = await prepareEmail(payload, order, "invoice-ready", {
      req: options.req,
    });
    return await deliver(payload, email, options);
  } catch (error) {
    if (isEmailLogWriteError(error)) throw error;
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
    const { email } = await prepareEmail(payload, order, "shipped-tracking", {
      req: options.req,
    });
    return await deliver(payload, email, options);
  } catch (error) {
    if (isEmailLogWriteError(error)) throw error;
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
    const { email } = await prepareEmail(payload, order, "order-cancelled", {
      req: options.req,
    });
    return await deliver(payload, email, options);
  } catch (error) {
    if (isEmailLogWriteError(error)) throw error;
    const message = sanitizeEmailError(error);
    log(
      payload,
      "warn",
      `[emails] order-cancelled failed for order ${(order as { id?: unknown } | null)?.id ?? "?"}: ${message}`
    );
    return { status: "failed", error: message };
  }
}

/* -------------------------------------------------------------------------- */
/* Operator resend (slice 3)                                                   */
/* -------------------------------------------------------------------------- */

export type ResendEmailErrorCode =
  | "invalid_type"
  | "not_found"
  | "no_recipient"
  | "disabled"
  | "not_configured"
  | "failed";

export type ResendEmailResult =
  | { ok: true; message: string; providerId?: string }
  | { ok: false; code: ResendEmailErrorCode; message: string };

function resendConfigProblem(): {
  code: "disabled" | "not_configured";
  message: string;
} | null {
  if (!orderEmailsEnabled()) {
    return {
      code: "disabled",
      message: "Order emails are disabled (ORDER_EMAILS_ENABLED is off)",
    };
  }
  if (!(process.env.RESEND_API_KEY ?? "").trim()) {
    return {
      code: "not_configured",
      message: "Order emails are not configured (RESEND_API_KEY is not set)",
    };
  }
  return null;
}

type LogRow = {
  id: number | string;
  attempts?: number | null;
};

async function findLogRow(
  payload: Payload,
  key: string
): Promise<LogRow | null> {
  const found = await payload.find({
    collection: "email-log",
    where: { key: { equals: key } },
    limit: 1,
    depth: 0,
    overrideAccess: true,
  });
  const doc = found?.docs?.[0] as LogRow | undefined;
  return doc ?? null;
}

/**
 * Explicit operator resend: upsert the existing `email-log` row (same unique
 * key) as `pending` and increment `attempts`. Unlike the automatic claim, an
 * existing row never blocks the send — the operator asked for it explicitly.
 */
async function beginResendAttempt(
  payload: Payload,
  email: PreparedEmail
): Promise<number | string> {
  const orderRef = orderIdForRelation(email.orderId);
  const base = {
    order: orderRef,
    type: email.type,
    recipient: email.recipient,
    subject: email.subject,
    status: "pending" as const,
    error: null,
    sentAt: null,
    providerId: null,
  };

  const updateExisting = async (row: LogRow): Promise<number | string> => {
    const attempts = (typeof row.attempts === "number" ? row.attempts : 0) + 1;
    const updated = await payload.update({
      collection: "email-log",
      id: row.id,
      overrideAccess: true,
      data: { ...base, attempts },
    });
    return (updated as { id?: number | string } | null)?.id ?? row.id;
  };

  const existing = await findLogRow(payload, email.key);
  if (existing) return updateExisting(existing);

  try {
    const created = await payload.create({
      collection: "email-log",
      overrideAccess: true,
      data: { key: email.key, ...base, attempts: 1 },
    });
    return created.id;
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    const race = await findLogRow(payload, email.key);
    if (race) return updateExisting(race);
    throw error;
  }
}

/** Load the order for a resend (depth 2 so templates get full data). */
async function loadOrderForResend(
  payload: Payload,
  order: Order | number | string
): Promise<Order | null> {
  if (order != null && typeof order === "object") return order as Order;
  return (await payload
    .findByID({
      collection: "orders",
      id: order,
      depth: 2,
      overrideAccess: true,
      disableErrors: true,
    })
    .catch(() => null)) as Order | null;
}

/** Send the prepared email and record the outcome on the existing log row. */
async function dispatchResend(
  payload: Payload,
  email: PreparedEmail,
  logId: number | string,
  recipient: string,
  type: EmailType
): Promise<ResendEmailResult> {
  let result: SendEmailResult;
  try {
    // The resend also honours the redirect: the log row keeps the customer as
    // `recipient`, but the send goes to `ORDER_EMAIL_REDIRECT_TO` when set.
    const deliveryTo = orderEmailDeliveryAddress(recipient);
    result = await sendEmail({
      to: deliveryTo,
      subject: email.subject,
      html: email.html,
      text: email.text,
    });
  } catch (error) {
    result = { ok: false, error: sanitizeEmailError(error) };
  }

  if (result.ok) {
    await bestEffort(payload, () =>
      markSent(payload, logId, result.providerId)
    );
    log(
      payload,
      "info",
      `[emails] resent ${email.key} resend=${result.providerId ?? "unknown"}`
    );
    return {
      ok: true,
      message: `${EMAIL_TYPE_LABELS[type]} sent to ${orderEmailDeliveryAddress(recipient)}`,
      providerId: result.providerId,
    };
  }

  if (result.skipped) {
    await bestEffort(payload, () => markSkipped(payload, logId, result.error));
    const code = /ORDER_EMAILS_ENABLED/i.test(result.error)
      ? "disabled"
      : "not_configured";
    return {
      ok: false,
      code,
      message: `Order emails could not be sent: ${result.error}`,
    };
  }

  const error = sanitizeEmailError(result.error);
  await bestEffort(payload, () => markFailed(payload, logId, error));
  log(payload, "warn", `[emails] resend failed ${email.key}: ${error}`);
  return {
    ok: false,
    code: "failed",
    message: `Email could not be sent: ${error}`,
  };
}

/**
 * Operator-initiated resend of one order email type.
 *
 * Rebuilds the email fresh from the order's current state (tracking fields,
 * `wavePdfUrl`, paid/unpaid wording, current contact email) and sends it to
 * the order's current contact address. It bypasses the automatic at-most-once
 * claim: the existing `email-log` row (same key) is reused, its `attempts`
 * counter incremented, and the result recorded — no duplicate row is created.
 * Never throws; returns a structured failure the endpoint maps to a status.
 */
export async function resendOrderEmail(
  payload: Payload,
  order: Order | number | string,
  type: EmailType
): Promise<ResendEmailResult> {
  if (!isEmailType(type)) {
    return {
      ok: false,
      code: "invalid_type",
      message: `Unknown email type: ${JSON.stringify(type)}`,
    };
  }

  try {
    const full = await loadOrderForResend(payload, order);
    if (!full) {
      return { ok: false, code: "not_found", message: "Order not found" };
    }

    const { email, recipient } = await prepareEmail(payload, full, type);
    if (!recipient) {
      return {
        ok: false,
        code: "no_recipient",
        message: "No email address on file for this client",
      };
    }

    const configProblem = resendConfigProblem();
    if (configProblem) return { ok: false, ...configProblem };

    const logId = await beginResendAttempt(payload, email);
    return await dispatchResend(payload, email, logId, recipient, type);
  } catch (error) {
    const message = sanitizeEmailError(error);
    const orderLabel =
      order != null && typeof order === "object"
        ? ((order as { id?: unknown }).id ?? "?")
        : String(order);
    log(
      payload,
      "warn",
      `[emails] resend failed for order ${orderLabel}: ${message}`
    );
    return {
      ok: false,
      code: "failed",
      message: `Email could not be sent: ${message}`,
    };
  }
}
