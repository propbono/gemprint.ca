/**
 * Shared types for customer order emails.
 *
 * The five email types are the full catalogue; slice 1 ships the builders and
 * triggers for `order-confirmation` and `payment-receipt` only.
 */

export type EmailType =
  | "order-confirmation"
  | "payment-receipt"
  | "invoice-ready"
  | "shipped-tracking"
  | "order-cancelled";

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
