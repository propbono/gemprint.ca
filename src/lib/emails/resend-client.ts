import {
  DEFAULT_EMAIL_FROM_ADDRESS,
  type EmailFrom,
  parseFromAddress,
} from "@/lib/email";
import { isPreviewSandboxDeployment } from "@/lib/site-url";
import { Resend } from "resend";
import type { SendEmailResult } from "./types";

/**
 * Lazy Resend client + order-email send wrapper.
 *
 * The client is never constructed at module scope: the Resend SDK throws when
 * given an undefined key, which would break local dev / CI / builds without
 * runtime envs. Without `RESEND_API_KEY` every send is reported as skipped and
 * nothing is constructed.
 *
 * `ORDER_EMAILS_ENABLED` is the kill switch for customer order emails — see
 * `orderEmailsEnabled` for the full predicate (including the non-develop
 * preview override). It is separate from the Payload email adapter so password
 * resets keep working when order emails are paused.
 */

export const EMAIL_SEND_TIMEOUT_MS = 5000;

let cachedClient: Resend | null = null;
let cachedClientKey: string | null = null;

function getResendClient(apiKey: string): Resend {
  if (cachedClient && cachedClientKey === apiKey) return cachedClient;
  cachedClient = new Resend(apiKey);
  cachedClientKey = apiKey;
  return cachedClient;
}

/**
 * False only when `ORDER_EMAILS_ENABLED` is explicitly `false` / `0` — or on a
 * non-develop preview deployment, where the outbound switch is always off
 * regardless of the inherited shared Preview value.
 */
export function orderEmailsEnabled(
  env: Record<string, string | undefined> = process.env
): boolean {
  if (isPreviewSandboxDeployment(env)) return false;
  const flag = env.ORDER_EMAILS_ENABLED;
  if (flag == null || flag.trim() === "") return true;
  const normalized = flag.trim().toLowerCase();
  return normalized !== "false" && normalized !== "0";
}

/**
 * The configured redirect target for customer order emails, or `null` when
 * `ORDER_EMAIL_REDIRECT_TO` is unset/blank.
 *
 * This is a staging-safety override: when set, every customer order email is
 * delivered to this address instead of the real recipient, while the
 * `email-log` row still records the intended customer as `recipient` and the
 * real send status. When unset, behaviour is unchanged.
 */
export function orderEmailRedirectTarget(
  env: Record<string, string | undefined> = process.env
): string | null {
  const redirect = (env.ORDER_EMAIL_REDIRECT_TO ?? "").trim();
  return redirect.length > 0 ? redirect : null;
}

/**
 * The address a customer order email is actually delivered to: the
 * `ORDER_EMAIL_REDIRECT_TO` target when configured, else the intended
 * recipient. The intended recipient is never lost — callers keep it for the
 * `email-log.recipient` field.
 */
export function orderEmailDeliveryAddress(
  intendedRecipient: string,
  env: Record<string, string | undefined> = process.env
): string {
  return orderEmailRedirectTarget(env) ?? intendedRecipient;
}

/** `Name <address>` header built from the parsed `EMAIL_FROM` value. */
export function formatFromAddress(from: EmailFrom): string {
  const name = from.name.trim();
  const address = from.address.trim();
  return name ? `${name} <${address}>` : address;
}

/** Reply-To: `EMAIL_TO` when set (the shared orders inbox), else the From address. */
export function resolveReplyToAddress(
  env: Record<string, string | undefined> = process.env
): string {
  return (env.EMAIL_TO ?? "").trim() || DEFAULT_EMAIL_FROM_ADDRESS;
}

/**
 * Strip anything sensitive from a provider/network error before it is stored
 * in `email-log.error` or logged: bearer tokens, Resend API keys and any URL
 * (a Wave PDF link is a bearer URL). Returns a short single-line message.
 */
export function sanitizeEmailError(error: unknown): string {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "email send failed";
  const cleaned = raw
    .replace(/https?:\/\/[^\s"'<>)]+/gi, "[link]")
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]")
    .replace(/\b(?:re|rs)_[A-Za-z0-9_-]{6,}\b/g, "[redacted]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);
  return cleaned || "email send failed";
}

export type SendEmailInput = {
  to: string;
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
};

export type SendEmailOptions = {
  /** Override for tests; defaults to `process.env`. */
  env?: Record<string, string | undefined>;
  /** Override for tests; defaults to {@link EMAIL_SEND_TIMEOUT_MS}. */
  timeoutMs?: number;
};

function interpretResendResponse(response: unknown): SendEmailResult {
  const { data, error } = (response ?? {}) as {
    data?: { id?: string } | null;
    error?: { message?: string } | string | null;
  };
  if (error) {
    const message =
      typeof error === "string" ? error : (error.message ?? "send failed");
    return { ok: false, error: sanitizeEmailError(message) };
  }
  const providerId =
    typeof data?.id === "string" && data.id.length > 0 ? data.id : undefined;
  return { ok: true, providerId };
}

async function dispatchResendSend(args: {
  apiKey: string;
  from: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  replyTo: string;
  timeoutMs: number;
}): Promise<SendEmailResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error("email send timed out")),
        args.timeoutMs
      );
    });
    const client = getResendClient(args.apiKey);
    const response = await Promise.race([
      client.emails.send({
        from: args.from,
        to: args.to,
        subject: args.subject,
        html: args.html,
        text: args.text,
        replyTo: args.replyTo,
      }),
      timeout,
    ]);
    return interpretResendResponse(response);
  } catch (error) {
    return { ok: false, error: sanitizeEmailError(error) };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Send one transactional email through Resend.
 *
 * Never throws: returns `{ ok: true, providerId }` on success, and
 * `{ ok: false, skipped: true, error }` when order emails are disabled or the
 * API key is missing. Network/provider errors and the timeout come back as
 * `{ ok: false, error }` with every URL/token redacted.
 */
export async function sendEmail(
  input: SendEmailInput,
  options: SendEmailOptions = {}
): Promise<SendEmailResult> {
  const env = options.env ?? process.env;

  if (!orderEmailsEnabled(env)) {
    return {
      ok: false,
      skipped: true,
      error: "ORDER_EMAILS_ENABLED is off",
    };
  }

  const apiKey = (env.RESEND_API_KEY ?? "").trim();
  if (!apiKey) {
    return { ok: false, skipped: true, error: "RESEND_API_KEY not set" };
  }

  return dispatchResendSend({
    apiKey,
    from: formatFromAddress(parseFromAddress(env.EMAIL_FROM)),
    to: input.to,
    subject: input.subject,
    html: input.html,
    text: input.text,
    replyTo: input.replyTo?.trim() || resolveReplyToAddress(env),
    timeoutMs: options.timeoutMs ?? EMAIL_SEND_TIMEOUT_MS,
  });
}
