/**
 * Per-IP fixed-window rate limits for unauthenticated server actions
 * (`sendContactEmail`, `signupCustomer`, `requestCustomerPasswordReset`,
 * `resendCustomerVerification`).
 *
 * Built on the same bounded in-memory limiter as the public price endpoint
 * (see `rate-limit.ts` for the per-instance limitation). Each action gets its
 * own limiter and its own env-overridable budget so tests can tighten one
 * without affecting the others; config is re-read on every call.
 *
 * Fail-safe: reading the request headers is wrapped so a server action invoked
 * without a request scope (or with unreadable headers) falls back to the
 * bounded shared `unknown` bucket instead of throwing or allowing unlimited
 * traffic. The limiter itself is a plain in-memory Map with a hard key cap.
 */

import { headers } from "next/headers";
import {
  type RateLimitConfig,
  type RateLimitResult,
  UNKNOWN_CLIENT_IP,
  createConfiguredLimiter,
  extractClientIp,
  resolveEndpointRateLimitConfig,
} from "./rate-limit";

const MINUTE_MS = 60_000;

/** Contact form: a person rarely needs more than a handful of messages. */
export const CONTACT_FORM_RATE_LIMIT_DEFAULT: RateLimitConfig = {
  limit: 5,
  windowMs: 15 * MINUTE_MS,
};

/** Signup: allow a few retries from a shared office/school NAT per hour. */
export const SIGNUP_RATE_LIMIT_DEFAULT: RateLimitConfig = {
  limit: 10,
  windowMs: 60 * MINUTE_MS,
};

/** Forgot-password: also caps outbound reset emails per IP. */
export const PASSWORD_RESET_RATE_LIMIT_DEFAULT: RateLimitConfig = {
  limit: 5,
  windowMs: 15 * MINUTE_MS,
};

/** Email-verification resend: caps outbound verification emails per IP. */
export const EMAIL_VERIFICATION_RESEND_RATE_LIMIT_DEFAULT: RateLimitConfig = {
  limit: 5,
  windowMs: 15 * MINUTE_MS,
};

export function resolveContactFormRateLimitConfig(
  env: Record<string, string | undefined> = process.env
): RateLimitConfig {
  return resolveEndpointRateLimitConfig(
    env,
    {
      maxVar: "CONTACT_FORM_RATE_LIMIT_MAX",
      windowVar: "CONTACT_FORM_RATE_LIMIT_WINDOW_MS",
    },
    CONTACT_FORM_RATE_LIMIT_DEFAULT
  );
}

export function resolveSignupRateLimitConfig(
  env: Record<string, string | undefined> = process.env
): RateLimitConfig {
  return resolveEndpointRateLimitConfig(
    env,
    {
      maxVar: "SIGNUP_RATE_LIMIT_MAX",
      windowVar: "SIGNUP_RATE_LIMIT_WINDOW_MS",
    },
    SIGNUP_RATE_LIMIT_DEFAULT
  );
}

export function resolvePasswordResetRateLimitConfig(
  env: Record<string, string | undefined> = process.env
): RateLimitConfig {
  return resolveEndpointRateLimitConfig(
    env,
    {
      maxVar: "PASSWORD_RESET_RATE_LIMIT_MAX",
      windowVar: "PASSWORD_RESET_RATE_LIMIT_WINDOW_MS",
    },
    PASSWORD_RESET_RATE_LIMIT_DEFAULT
  );
}

export function resolveEmailVerificationResendRateLimitConfig(
  env: Record<string, string | undefined> = process.env
): RateLimitConfig {
  return resolveEndpointRateLimitConfig(
    env,
    {
      maxVar: "EMAIL_VERIFICATION_RESEND_RATE_LIMIT_MAX",
      windowVar: "EMAIL_VERIFICATION_RESEND_RATE_LIMIT_WINDOW_MS",
    },
    EMAIL_VERIFICATION_RESEND_RATE_LIMIT_DEFAULT
  );
}

const contactFormLimiter = createConfiguredLimiter(
  resolveContactFormRateLimitConfig
);
const signupLimiter = createConfiguredLimiter(resolveSignupRateLimitConfig);
const passwordResetLimiter = createConfiguredLimiter(
  resolvePasswordResetRateLimitConfig
);
const emailVerificationResendLimiter = createConfiguredLimiter(
  resolveEmailVerificationResendRateLimitConfig
);

export function checkContactFormRateLimit(
  clientKey: string,
  now: number = Date.now()
): RateLimitResult {
  return contactFormLimiter.check(clientKey, now);
}

export function resetContactFormRateLimit(): void {
  contactFormLimiter.reset();
}

export function checkSignupRateLimit(
  clientKey: string,
  now: number = Date.now()
): RateLimitResult {
  return signupLimiter.check(clientKey, now);
}

export function resetSignupRateLimit(): void {
  signupLimiter.reset();
}

export function checkPasswordResetRateLimit(
  clientKey: string,
  now: number = Date.now()
): RateLimitResult {
  return passwordResetLimiter.check(clientKey, now);
}

export function resetPasswordResetRateLimit(): void {
  passwordResetLimiter.reset();
}

export function checkEmailVerificationResendRateLimit(
  clientKey: string,
  now: number = Date.now()
): RateLimitResult {
  return emailVerificationResendLimiter.check(clientKey, now);
}

export function resetEmailVerificationResendRateLimit(): void {
  emailVerificationResendLimiter.reset();
}

/**
 * The caller's IP for a server action. Falls back to the shared `unknown`
 * bucket when the request headers are unavailable, so the action stays
 * bounded instead of failing open or throwing.
 */
export async function getActionClientIp(): Promise<string> {
  try {
    return extractClientIp(await headers());
  } catch {
    return UNKNOWN_CLIENT_IP;
  }
}
