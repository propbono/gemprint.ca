"use server";

import {
  checkEmailVerificationResendRateLimit,
  checkPasswordResetRateLimit,
  checkSignupRateLimit,
  getActionClientIp,
} from "@/lib/action-rate-limit";
import {
  CUSTOMER_AUTH_COOKIE_NAME,
  customerAuthCookieOptions,
} from "@/lib/customer-session";
import {
  CUSTOMER_EMAIL_VERIFICATION_EXPIRATION_MS,
  CUSTOMER_EMAIL_VERIFICATION_INVALID_TOKEN_MESSAGE,
  CUSTOMER_EMAIL_VERIFICATION_RESEND_NEUTRAL_MESSAGE,
  CUSTOMER_EMAIL_VERIFICATION_SUCCESS_MESSAGE,
  buildCustomerVerificationEmail,
  buildCustomerVerificationText,
  buildCustomerVerificationUrl,
  generateEmailVerificationToken,
  hashEmailVerificationToken,
  verifyEmailVerificationToken,
} from "@/lib/email-verification";
import {
  CUSTOMER_PASSWORD_RESET_INVALID_TOKEN_MESSAGE,
  CUSTOMER_PASSWORD_RESET_NEUTRAL_MESSAGE,
  CUSTOMER_PASSWORD_RESET_SUCCESS_MESSAGE,
} from "@/lib/password-reset";
import { resolvePublicSiteUrl } from "@/lib/site-url";
import { logoutCustomer as logoutCustomerFromSession } from "./account-session";
import { cookies } from "next/headers";
import { getPayload } from "payload";
import { z } from "zod";
import config from "../../payload.config";

type Payload = Awaited<ReturnType<typeof getPayload>>;

/**
 * Send the branded customer verification email (advisory only — callers keep
 * their own failure handling). Shared by signup and resend so the token/URL
 * and template wiring live in one place.
 */
async function sendCustomerVerificationEmail(
  payload: Payload,
  args: { name: string; email: string; token: string }
): Promise<void> {
  const siteUrl = resolvePublicSiteUrl();
  const verifyUrl = buildCustomerVerificationUrl({
    siteUrl,
    token: args.token,
    email: args.email,
  });
  await payload.sendEmail({
    to: args.email,
    subject: "Verify your Gemprint email",
    html: buildCustomerVerificationEmail({
      siteUrl,
      name: args.name,
      email: args.email,
      verifyUrl,
    }),
    text: buildCustomerVerificationText({
      siteUrl,
      name: args.name,
      email: args.email,
      verifyUrl,
    }),
  });
}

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

    // New self-signups start unverified and receive one verification email.
    // Only the hash of the random token is stored; the raw token travels in
    // the emailed link. Verification flips emailVerified; the hash is retained
    // so a replayed link resolves idempotently without another write.
    const verificationToken = generateEmailVerificationToken();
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
        emailVerified: false,
        emailVerificationToken: hashEmailVerificationToken(verificationToken),
        emailVerificationExpiration: new Date(
          Date.now() + CUSTOMER_EMAIL_VERIFICATION_EXPIRATION_MS
        ).toISOString(),
      },
    });

    if (!customer?.id) {
      return {
        ok: false,
        error: "We could not create your account right now — please try again.",
      };
    }

    // Verification email is advisory: a send failure must never fail signup —
    // the account already exists and the customer can resend the link.
    try {
      await sendCustomerVerificationEmail(payload, {
        name,
        email: email.toLowerCase(),
        token: verificationToken,
      });
    } catch {
      // Advisory only — see above.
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

// Sign-out lives in a zod-free server-action module so the header (rendered on
// every route) does not pull this module's zod schemas into the client bundle.
// This thin action keeps `logoutCustomer` exported from `@/actions/account`
// for existing importers.
export async function logoutCustomer(): Promise<void> {
  return logoutCustomerFromSession();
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

const verifyEmailSchema = z.object({
  token: z
    .string()
    .min(1, "This verification link is missing its token.")
    .max(400),
  email: z.string().trim().email("Enter a valid email.").max(200),
});

export type VerifyCustomerEmailResult =
  | { ok: true; message: string }
  | {
      ok: false;
      error: string;
      code: "invalid_token" | "validation" | "unknown";
    };

/**
 * Confirms a customer's email address from a verification link. The token is
 * bound to the email (the lookup is by email and the stored value is the
 * token's SHA-256 hash), single use (confirming the address flips
 * `emailVerified`) and expiring (the stored `emailVerificationExpiration`
 * must still be in the future). The token is always validated first and its
 * hash is retained, so an already-verified account is idempotent only for the
 * link's holder: a replayed link resolves to success without another write.
 * Invalid, expired and unknown tokens all return the same neutral error, so a
 * wrong or stale link never reveals whether the account exists or whether it
 * is verified.
 */
export async function verifyCustomerEmail(
  input: unknown
): Promise<VerifyCustomerEmailResult> {
  const parsed = verifyEmailSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return {
      ok: false,
      code: "validation",
      error: issue?.message ?? "Please check the link and try again.",
    };
  }

  const { token } = parsed.data;
  const email = parsed.data.email.toLowerCase();

  try {
    const payload = await getPayload({ config });
    const existing = await payload.find({
      collection: "customers",
      where: { email: { equals: email } },
      limit: 1,
      depth: 0,
      overrideAccess: true,
    });
    const customer = existing.docs[0];
    if (!customer) {
      return {
        ok: false,
        code: "invalid_token",
        error: CUSTOMER_EMAIL_VERIFICATION_INVALID_TOKEN_MESSAGE,
      };
    }

    const storedToken = customer.emailVerificationToken;
    const expiration = customer.emailVerificationExpiration;
    const valid =
      typeof storedToken === "string" &&
      storedToken.length > 0 &&
      typeof expiration === "string" &&
      Date.parse(expiration) > Date.now() &&
      verifyEmailVerificationToken(token, storedToken);

    if (!valid) {
      return {
        ok: false,
        code: "invalid_token",
        error: CUSTOMER_EMAIL_VERIFICATION_INVALID_TOKEN_MESSAGE,
      };
    }

    // Idempotent: the token is valid and bound to this email, but the address
    // is already verified (a replayed link) — resolve to success without
    // another write.
    if (customer.emailVerified === true) {
      return { ok: true, message: CUSTOMER_EMAIL_VERIFICATION_SUCCESS_MESSAGE };
    }

    await payload.update({
      collection: "customers",
      id: customer.id,
      overrideAccess: true,
      data: {
        emailVerified: true,
      },
    });

    return { ok: true, message: CUSTOMER_EMAIL_VERIFICATION_SUCCESS_MESSAGE };
  } catch {
    return {
      ok: false,
      code: "unknown",
      error: "We could not verify your email right now — please try again.",
    };
  }
}

const resendVerificationSchema = z.object({
  email: z.string().trim().email("Enter a valid email.").max(200),
});

export type ResendCustomerVerificationResult =
  | { ok: true; message: string }
  | { ok: false; error: string };

/**
 * Resends the verification email. Rate limited per IP and deliberately neutral:
 * unknown emails and already-verified accounts take the exact same success
 * path (no email, no signal) as a genuine resend, so accounts cannot be
 * enumerated. A real resend sends the branded email through the always-on
 * Payload email adapter (the same path as password resets, independent of the
 * order-email kill switch) and stores the fresh single-use token only after
 * the send is confirmed, so a failed send never invalidates a previously
 * delivered link.
 */
export async function resendCustomerVerification(
  input: unknown
): Promise<ResendCustomerVerificationResult> {
  const rateLimit = checkEmailVerificationResendRateLimit(
    await getActionClientIp()
  );
  if (!rateLimit.allowed) {
    return {
      ok: false,
      error: "Too many verification emails — please try again later.",
    };
  }

  const parsed = resendVerificationSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Enter a valid email.",
    };
  }

  const email = parsed.data.email.toLowerCase();

  try {
    const payload = await getPayload({ config });
    const existing = await payload.find({
      collection: "customers",
      where: { email: { equals: email } },
      limit: 1,
      depth: 0,
      overrideAccess: true,
    });
    const customer = existing.docs[0];

    // Only a real, still-unverified account gets a new token + email.
    if (customer && customer.emailVerified !== true) {
      const token = generateEmailVerificationToken();

      try {
        await sendCustomerVerificationEmail(payload, {
          name: customer.name,
          email,
          token,
        });
      } catch {
        // A failed send must not rotate the stored token: the previously
        // delivered link stays valid. The neutral response below is unchanged.
        return {
          ok: true,
          message: CUSTOMER_EMAIL_VERIFICATION_RESEND_NEUTRAL_MESSAGE,
        };
      }

      // Store the new token hash only after the email is confirmed sent, so a
      // failed/skipped send never invalidates a previously delivered link.
      await payload.update({
        collection: "customers",
        id: customer.id,
        overrideAccess: true,
        data: {
          emailVerificationToken: hashEmailVerificationToken(token),
          emailVerificationExpiration: new Date(
            Date.now() + CUSTOMER_EMAIL_VERIFICATION_EXPIRATION_MS
          ).toISOString(),
        },
      });
    }
  } catch {
    // Delivery failures and DB errors must not reveal whether the account
    // exists. The response below is unchanged.
  }

  return {
    ok: true,
    message: CUSTOMER_EMAIL_VERIFICATION_RESEND_NEUTRAL_MESSAGE,
  };
}
