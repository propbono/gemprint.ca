"use server";

import {
  checkPasswordResetRateLimit,
  checkSignupRateLimit,
  getActionClientIp,
} from "@/lib/action-rate-limit";
import {
  CUSTOMER_AUTH_COOKIE_NAME,
  customerAuthCookieOptions,
} from "@/lib/customer-session";
import {
  CUSTOMER_PASSWORD_RESET_INVALID_TOKEN_MESSAGE,
  CUSTOMER_PASSWORD_RESET_NEUTRAL_MESSAGE,
  CUSTOMER_PASSWORD_RESET_SUCCESS_MESSAGE,
} from "@/lib/password-reset";
import { cookies } from "next/headers";
import { getPayload } from "payload";
import { z } from "zod";
import config from "../../payload.config";

const signupSchema = z.object({
  name: z.string().trim().min(1).max(200),
  company: z.string().trim().max(200).optional().default(""),
  email: z.string().trim().email().max(200),
  phone: z.string().trim().max(40).optional().default(""),
  password: z.string().min(8).max(200),
});

export type SignupResult = { ok: true } | { ok: false; error: string };

const SIGNUP_RATE_LIMIT_ERROR =
  "Too many sign-up attempts — please try again later.";

/**
 * Customer self-signup. `customers.create` is operator-only by design, so this
 * action uses the local API with `overrideAccess: true` to create the account
 * and link its `client` (the scoping key for reading orders). It never sets a
 * session — the client then signs in through the `loginCustomer` action.
 *
 * The response is deliberately neutral about whether the email already has an
 * account: an existing email returns the same `{ ok: true }` as a new one,
 * creates no duplicate `clients`/`customers` rows, sends nothing, and never
 * returns the existing customer id. The client then proceeds to sign in with
 * the submitted credentials, so a returning customer with the right password
 * signs in and a wrong password gets the existing neutral login error.
 */
export async function signupCustomer(input: unknown): Promise<SignupResult> {
  const rateLimit = checkSignupRateLimit(await getActionClientIp());
  if (!rateLimit.allowed) {
    return { ok: false, error: SIGNUP_RATE_LIMIT_ERROR };
  }

  const parsed = signupSchema.safeParse(input);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    return {
      ok: false,
      error: firstIssue
        ? `${firstIssue.path.join(".")}: ${firstIssue.message}`
        : "Please check the form and try again.",
    };
  }

  const { name, company, email, phone, password } = parsed.data;

  try {
    const payload = await getPayload({ config });

    const existing = await payload.find({
      collection: "customers",
      where: { email: { equals: email.toLowerCase() } },
      limit: 1,
      depth: 0,
      overrideAccess: true,
    });
    if (existing.docs[0]) {
      // Same shape as a fresh signup: no enumeration signal, no writes.
      return { ok: true };
    }

    const client = await payload.create({
      collection: "clients",
      overrideAccess: true,
      data: {
        name: company || name,
        email: email.toLowerCase(),
        phone: phone || undefined,
      },
    });

    const customer = await payload.create({
      collection: "customers",
      overrideAccess: true,
      data: {
        name,
        company: company || undefined,
        phone: phone || undefined,
        email: email.toLowerCase(),
        password,
        client: client.id,
      },
    });

    if (!customer?.id) {
      return {
        ok: false,
        error: "We could not create your account right now — please try again.",
      };
    }

    return { ok: true };
  } catch {
    return {
      ok: false,
      error: "We could not create your account right now — please try again.",
    };
  }
}

const loginSchema = z.object({
  email: z.string().trim().email("Enter a valid email.").max(200),
  password: z.string().min(1, "Password is required.").max(200),
});

export type LoginResult = { ok: true } | { ok: false; error: string };

const SIGN_IN_FALLBACK_ERROR =
  "Sign in failed — check your email and password.";

function loginErrorMessage(error: unknown): string {
  if (!error || typeof error !== "object") return SIGN_IN_FALLBACK_ERROR;
  const err = error as { message?: unknown; data?: unknown };
  const data = err.data as { errors?: unknown } | null | undefined;
  if (Array.isArray(data?.errors)) {
    const first = data.errors[0] as { message?: unknown } | undefined;
    if (typeof first?.message === "string" && first.message.trim()) {
      return first.message;
    }
  }
  if (typeof err.message === "string" && err.message.trim()) {
    return err.message;
  }
  return SIGN_IN_FALLBACK_ERROR;
}

/**
 * Signs a customer in through Payload's local login operation and stores the
 * returned JWT in the storefront's own cookie. Payload stays the token
 * authority (signature, expiry, lockout/maxLoginAttempts); only the cookie
 * name is ours so `/admin`'s `payload-token` session is never overwritten.
 */
export async function loginCustomer(input: unknown): Promise<LoginResult> {
  const parsed = loginSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? SIGN_IN_FALLBACK_ERROR,
    };
  }

  try {
    const payload = await getPayload({ config });
    const result = await payload.login({
      collection: "customers",
      data: {
        email: parsed.data.email.toLowerCase(),
        password: parsed.data.password,
      },
    });
    const token = result?.token;
    if (typeof token !== "string" || token.length === 0) {
      return { ok: false, error: SIGN_IN_FALLBACK_ERROR };
    }
    const cookieStore = await cookies();
    cookieStore.set(
      CUSTOMER_AUTH_COOKIE_NAME,
      token,
      customerAuthCookieOptions()
    );
    return { ok: true };
  } catch (error) {
    return { ok: false, error: loginErrorMessage(error) };
  }
}

/** Clears only the storefront customer cookie; the admin session is untouched. */
export async function logoutCustomer(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(CUSTOMER_AUTH_COOKIE_NAME, "", customerAuthCookieOptions(0));
}

const forgotPasswordSchema = z.object({
  email: z.string().trim().email("Enter a valid email.").max(200),
});

export type CustomerPasswordResetRequestResult =
  | { ok: true; message: string }
  | { ok: false; error: string };

/**
 * Starts Payload's own forgot-password flow for a customer. Payload generates
 * the token, stores its expiry and sends the branded email (through the
 * configured Resend/console adapter). The result is always the same neutral
 * success for existing and unknown emails, so accounts cannot be enumerated;
 * only a malformed email is rejected.
 */
export async function requestCustomerPasswordReset(
  input: unknown
): Promise<CustomerPasswordResetRequestResult> {
  const rateLimit = checkPasswordResetRateLimit(await getActionClientIp());
  if (!rateLimit.allowed) {
    return {
      ok: false,
      error: "Too many reset requests — please try again later.",
    };
  }

  const parsed = forgotPasswordSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Enter a valid email.",
    };
  }

  const email = parsed.data.email.toLowerCase();

  try {
    const payload = await getPayload({ config });
    await payload.forgotPassword({
      collection: "customers",
      data: { email },
      overrideAccess: true,
    });
  } catch {
    // Delivery failures, throttled repeat requests and other errors must not
    // reveal whether the account exists. The response below is unchanged.
  }

  return { ok: true, message: CUSTOMER_PASSWORD_RESET_NEUTRAL_MESSAGE };
}

const resetPasswordSchema = z
  .object({
    token: z
      .string()
      .min(1, "This password reset link is missing its token.")
      .max(400),
    password: z
      .string()
      .min(8, "Password must be at least 8 characters.")
      .max(200),
    confirmPassword: z.string().min(1, "Confirm your password."),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords do not match.",
    path: ["confirmPassword"],
  });

export type CustomerPasswordResetResult =
  | { ok: true; message: string }
  | {
      ok: false;
      error: string;
      code: "invalid_token" | "validation" | "unknown";
    };

function isInvalidTokenError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const err = error as { message?: unknown; status?: unknown };
  if (err.status === 403 || err.status === 404) return true;
  const message =
    typeof err.message === "string" ? err.message.toLowerCase() : "";
  return (
    message.includes("token") &&
    (message.includes("invalid") || message.includes("expired"))
  );
}

function validationErrorMessage(error: unknown): string | null {
  if (!error || typeof error !== "object") return null;
  const err = error as { data?: unknown; name?: unknown };
  if (err.name !== "ValidationError") return null;
  const data = err.data as { errors?: { message?: unknown }[] } | undefined;
  const first = data?.errors?.[0]?.message;
  return typeof first === "string" && first.trim() ? first : null;
}

/**
 * Completes Payload's reset-password flow for a customer. The token is
 * validated (single use + expiry) by Payload itself; the returned session
 * token is deliberately discarded — the customer signs in through the normal
 * login form afterwards.
 */
export async function resetCustomerPassword(
  input: unknown
): Promise<CustomerPasswordResetResult> {
  const parsed = resetPasswordSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return {
      ok: false,
      code: "validation",
      error: issue?.message ?? "Please check the form and try again.",
    };
  }

  try {
    const payload = await getPayload({ config });
    await payload.resetPassword({
      collection: "customers",
      data: {
        token: parsed.data.token,
        password: parsed.data.password,
      },
      overrideAccess: true,
    });
    return { ok: true, message: CUSTOMER_PASSWORD_RESET_SUCCESS_MESSAGE };
  } catch (error) {
    if (isInvalidTokenError(error)) {
      return {
        ok: false,
        code: "invalid_token",
        error: CUSTOMER_PASSWORD_RESET_INVALID_TOKEN_MESSAGE,
      };
    }
    const validationError = validationErrorMessage(error);
    if (validationError) {
      return { ok: false, code: "validation", error: validationError };
    }
    return {
      ok: false,
      code: "unknown",
      error: "We could not reset your password right now — please try again.",
    };
  }
}
