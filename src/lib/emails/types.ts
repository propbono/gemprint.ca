/**
 * Shared types for customer order emails.
 *
 * The five email types are the full catalogue of customer order emails.
 */

/**
 * Single source of truth for the customer order email types: key + operator
 * label, in the operator panel's display order. The `EmailType` union, the
 * runtime `EMAIL_TYPES` array, the `EMAIL_TYPE_LABELS` lookup and the
 * `email-log.type` select options are all derived from this tuple, so adding
 * an email type here updates every one of them (and the compiler flags any
 * exhaustive switch that has not caught up).
 */
export const ORDER_EMAIL_TYPE_DEFS = [
  { type: "order-confirmation", label: "Order confirmation" },
  { type: "payment-receipt", label: "Payment receipt" },
  { type: "invoice-ready", label: "Invoice ready" },
  { type: "shipped-tracking", label: "Shipped / tracking" },
  { type: "order-cancelled", label: "Order cancelled" },
] as const;

export type OrderEmailTypeDef = (typeof ORDER_EMAIL_TYPE_DEFS)[number];

export type EmailType = OrderEmailTypeDef["type"];

/** All five customer order email types, in the operator panel's display order. */
export const EMAIL_TYPES: EmailType[] = ORDER_EMAIL_TYPE_DEFS.map(
  (def) => def.type
);

/** Operator-facing label per email type. */
export const EMAIL_TYPE_LABELS = Object.fromEntries(
  ORDER_EMAIL_TYPE_DEFS.map((def) => [def.type, def.label])
) as Record<EmailType, string>;

/** Payload `select` options for the `email-log.type` field. */
export const EMAIL_TYPE_SELECT_OPTIONS: { label: string; value: EmailType }[] =
  ORDER_EMAIL_TYPE_DEFS.map((def) => ({ label: def.label, value: def.type }));

export type EmailLogStatus = "pending" | "sent" | "failed" | "skipped";

/** The plain-text + HTML pair every template builder returns. */
export type BuiltEmail = {
  subject: string;
  html: string;
  text: string;
};

/** Result of the low-level Resend send wrapper (`resend-client.ts`). */
export type SendEmailResult =
  | { ok: true; providerId?: string }
  | { ok: false; skipped: true; error: string }
  | { ok: false; skipped?: false; error: string };

/** Advisory outcome returned by the public notifiers. Never throws. */
export type EmailSendOutcome =
  | { status: "sent"; providerId?: string }
  | { status: "skipped"; reason: string }
  | { status: "duplicate" }
  | { status: "failed"; error: string };
