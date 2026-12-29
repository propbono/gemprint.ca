// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getPayload: vi.fn(),
  headers: vi.fn(),
  sendEmail: vi.fn(),
  cookieStore: {
    get: vi.fn(),
    set: vi.fn(),
    delete: vi.fn(),
  },
}));

vi.mock("payload", async (importOriginal) => {
  const actual = await importOriginal<typeof import("payload")>();
  return { ...actual, getPayload: mocks.getPayload };
});

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => mocks.cookieStore),
  headers: mocks.headers,
}));

import {
  resetEmailVerificationResendRateLimit,
  resetPasswordResetRateLimit,
  resetSignupRateLimit,
} from "@/lib/action-rate-limit";
import {
  CUSTOMER_AUTH_COOKIE_NAME,
  CUSTOMER_AUTH_TOKEN_EXPIRATION_SECONDS,
} from "@/lib/customer-session";
import {
  CUSTOMER_EMAIL_VERIFICATION_INVALID_TOKEN_MESSAGE,
  CUSTOMER_EMAIL_VERIFICATION_RESEND_NEUTRAL_MESSAGE,
  CUSTOMER_EMAIL_VERIFICATION_SUCCESS_MESSAGE,
  hashEmailVerificationToken,
} from "@/lib/email-verification";
import {
  CUSTOMER_PASSWORD_RESET_INVALID_TOKEN_MESSAGE,
  CUSTOMER_PASSWORD_RESET_NEUTRAL_MESSAGE,
  CUSTOMER_PASSWORD_RESET_SUCCESS_MESSAGE,
} from "@/lib/password-reset";
import {
  loginCustomer,
  requestCustomerPasswordReset,
  resendCustomerVerification,
  resetCustomerPassword,
  signupCustomer,
  verifyCustomerEmail,
} from "./account";
import { logoutCustomer } from "./account-session";
import { logoutCustomer as accountLogoutCustomer } from "./account";

const forgotPassword = vi.fn();
const resetPassword = vi.fn();
const login = vi.fn();
const find = vi.fn();
const create = vi.fn();
const update = vi.fn();

const VALID_SIGNUP = {
  name: "Jane Doe",
  company: "Acme",
  email: "Jane@Example.com",
  phone: "4165551234",
  password: "password123",
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getPayload.mockResolvedValue({
    forgotPassword,
    resetPassword,
    login,
    find,
    create,
    update,
    sendEmail: mocks.sendEmail,
  });
  mocks.sendEmail.mockResolvedValue({ id: "email_123" });
  mocks.headers.mockResolvedValue(
    new Headers({ "x-forwarded-for": "198.51.100.7" })
  );
  resetSignupRateLimit();
  resetPasswordResetRateLimit();
  resetEmailVerificationResendRateLimit();
});

afterEach(() => {
  process.env.SIGNUP_RATE_LIMIT_MAX = undefined;
  process.env.SIGNUP_RATE_LIMIT_WINDOW_MS = undefined;
  process.env.PASSWORD_RESET_RATE_LIMIT_MAX = undefined;
  process.env.PASSWORD_RESET_RATE_LIMIT_WINDOW_MS = undefined;
  process.env.EMAIL_VERIFICATION_RESEND_RATE_LIMIT_MAX = undefined;
  process.env.EMAIL_VERIFICATION_RESEND_RATE_LIMIT_WINDOW_MS = undefined;
  resetSignupRateLimit();
  resetPasswordResetRateLimit();
  resetEmailVerificationResendRateLimit();
});

describe("signupCustomer", () => {
  it("creates a client and customer for a new email and returns a neutral ok", async () => {
    find.mockResolvedValue({ docs: [] });
    create.mockResolvedValueOnce({ id: 21 }).mockResolvedValueOnce({ id: 42 });

    const result = await signupCustomer(VALID_SIGNUP);

    expect(result).toEqual({ ok: true });
    expect(JSON.stringify(result)).not.toContain("42");
    expect(find).toHaveBeenCalledWith({
      collection: "customers",
      where: { email: { equals: "jane@example.com" } },
      limit: 1,
      depth: 0,
      overrideAccess: true,
    });
    expect(create).toHaveBeenCalledTimes(2);
    expect(create).toHaveBeenNthCalledWith(1, {
      collection: "clients",
      overrideAccess: true,
      data: {
        name: "Acme",
        email: "jane@example.com",
        phone: "4165551234",
      },
    });
    expect(create).toHaveBeenNthCalledWith(2, {
      collection: "customers",
      overrideAccess: true,
      data: {
        name: "Jane Doe",
        company: "Acme",
        phone: "4165551234",
        email: "jane@example.com",
        password: "password123",
        client: 21,
        emailVerified: false,
        emailVerificationToken: expect.stringMatching(/^[a-f0-9]{64}$/),
        emailVerificationExpiration: expect.any(String),
      },
    });

    // One branded verification email goes out for the new address.
    expect(mocks.sendEmail).toHaveBeenCalledTimes(1);
    const emailCall = mocks.sendEmail.mock.calls[0][0];
    expect(emailCall.to).toBe("jane@example.com");
    expect(emailCall.subject).toMatch(/verify/i);
    // Branded layout: shared logo header, heading, button and footer.
    expect(emailCall.html).toContain("/images/gemprint-logo-email.png");
    expect(emailCall.html).toContain(">Verify your email</h1>");
    expect(emailCall.html).toContain(">Verify email</a>");
    expect(emailCall.html).toContain("orders@gemprint.ca");
    expect(emailCall.html).toContain("/account/verify-email?token=");
    expect(emailCall.html).not.toContain("/admin");
    expect(emailCall.text).toContain("/images/gemprint-logo-email.png");
    expect(emailCall.text).toContain("/account/verify-email?token=");
  });

  it("returns the same neutral success for an existing email without writes or leaks", async () => {
    find.mockResolvedValue({
      docs: [{ id: 99, email: "jane@example.com" }],
    });

    const existing = await signupCustomer({
      ...VALID_SIGNUP,
      email: "jane@example.com",
    });

    expect(existing).toEqual({ ok: true });
    expect(create).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();
    const serialized = JSON.stringify(existing);
    expect(serialized).not.toContain("99");
    expect(serialized).not.toMatch(/exists|sign in|already/i);

    // A brand-new email produces an identical shape.
    find.mockResolvedValue({ docs: [] });
    create.mockResolvedValueOnce({ id: 21 }).mockResolvedValueOnce({ id: 43 });
    const fresh = await signupCustomer({
      ...VALID_SIGNUP,
      email: "fresh@example.com",
    });
    expect(fresh).toEqual(existing);
  });

  it("rate limits signups per IP without touching Payload", async () => {
    process.env.SIGNUP_RATE_LIMIT_MAX = "1";
    find.mockResolvedValue({ docs: [] });
    create.mockResolvedValueOnce({ id: 21 }).mockResolvedValueOnce({ id: 42 });

    await expect(signupCustomer(VALID_SIGNUP)).resolves.toEqual({ ok: true });

    const limited = await signupCustomer(VALID_SIGNUP);
    expect(limited.ok).toBe(false);
    if (!limited.ok) expect(limited.error).toMatch(/too many/i);
    expect(find).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledTimes(2);
  });

  it("rejects invalid input before calling Payload", async () => {
    const result = await signupCustomer({
      ...VALID_SIGNUP,
      email: "not-an-email",
    });

    expect(result.ok).toBe(false);
    expect(mocks.getPayload).not.toHaveBeenCalled();
  });
});

describe("loginCustomer", () => {
  it("calls payload.login and sets only the customer session cookie", async () => {
    login.mockResolvedValue({
      token: "customer-jwt",
      user: { id: 10, collection: "customers" },
    });

    const result = await loginCustomer({
      email: "  Jane@Example.COM ",
      password: "password123",
    });

    expect(result).toEqual({ ok: true });
    expect(login).toHaveBeenCalledWith({
      collection: "customers",
      data: { email: "jane@example.com", password: "password123" },
    });
    expect(mocks.cookieStore.set).toHaveBeenCalledTimes(1);
    expect(mocks.cookieStore.set).toHaveBeenCalledWith(
      CUSTOMER_AUTH_COOKIE_NAME,
      "customer-jwt",
      expect.objectContaining({
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        maxAge: CUSTOMER_AUTH_TOKEN_EXPIRATION_SECONDS,
      })
    );
    expect(mocks.cookieStore.set).not.toHaveBeenCalledWith(
      "payload-token",
      expect.anything(),
      expect.anything()
    );
  });

  it("leaves an existing admin payload-token cookie untouched", async () => {
    const jar = new Map<string, string>([["payload-token", "admin-jwt"]]);
    mocks.cookieStore.set.mockImplementation((name: string, value: string) => {
      jar.set(name, value);
    });
    login.mockResolvedValue({ token: "customer-jwt" });

    await loginCustomer({ email: "jane@example.com", password: "secret123" });

    expect(jar.get("payload-token")).toBe("admin-jwt");
    expect(jar.get(CUSTOMER_AUTH_COOKIE_NAME)).toBe("customer-jwt");
  });

  it("returns Payload's lockout error without setting a cookie", async () => {
    login.mockRejectedValue(
      Object.assign(
        new Error(
          "This user is locked due to too many failed login attempts. Try again later."
        ),
        { name: "LockedAuth", status: 401 }
      )
    );

    const result = await loginCustomer({
      email: "jane@example.com",
      password: "wrong-password",
    });

    expect(result).toEqual({
      ok: false,
      error:
        "This user is locked due to too many failed login attempts. Try again later.",
    });
    expect(mocks.cookieStore.set).not.toHaveBeenCalled();
  });

  it("returns Payload's authentication error message", async () => {
    login.mockRejectedValue(
      Object.assign(new Error("The email or password provided is incorrect."), {
        name: "AuthenticationError",
        status: 401,
      })
    );

    await expect(
      loginCustomer({ email: "jane@example.com", password: "wrong" })
    ).resolves.toEqual({
      ok: false,
      error: "The email or password provided is incorrect.",
    });
  });

  it("rejects invalid input before calling Payload", async () => {
    const result = await loginCustomer({
      email: "not-an-email",
      password: "",
    });

    expect(result).toEqual({ ok: false, error: "Enter a valid email." });
    expect(mocks.getPayload).not.toHaveBeenCalled();
  });
});

describe("logoutCustomer", () => {
  it("clears only the customer session cookie", async () => {
    const jar = new Map<string, string>([
      ["payload-token", "admin-jwt"],
      [CUSTOMER_AUTH_COOKIE_NAME, "customer-jwt"],
    ]);
    mocks.cookieStore.set.mockImplementation((name: string, value: string) => {
      jar.set(name, value);
    });

    await logoutCustomer();

    expect(jar.get("payload-token")).toBe("admin-jwt");
    expect(jar.get(CUSTOMER_AUTH_COOKIE_NAME)).toBe("");
    expect(mocks.cookieStore.set).toHaveBeenCalledTimes(1);
    expect(mocks.cookieStore.set).toHaveBeenCalledWith(
      CUSTOMER_AUTH_COOKIE_NAME,
      "",
      expect.objectContaining({
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        maxAge: 0,
      })
    );
  });

  it("remains available from the account actions module", async () => {
    await accountLogoutCustomer();

    expect(mocks.cookieStore.set).toHaveBeenCalledWith(
      CUSTOMER_AUTH_COOKIE_NAME,
      "",
      expect.objectContaining({ maxAge: 0 })
    );
  });
});

describe("requestCustomerPasswordReset", () => {
  it("calls Payload's forgotPassword with the normalized customer email", async () => {
    forgotPassword.mockResolvedValue("reset-token");

    const result = await requestCustomerPasswordReset({
      email: "  Jane@Example.COM ",
    });

    expect(forgotPassword).toHaveBeenCalledWith({
      collection: "customers",
      data: { email: "jane@example.com" },
      overrideAccess: true,
    });
    expect(result).toEqual({
      ok: true,
      message: CUSTOMER_PASSWORD_RESET_NEUTRAL_MESSAGE,
    });
  });

  it("returns the same neutral response for existing and unknown emails", async () => {
    forgotPassword.mockResolvedValueOnce("reset-token");
    const known = await requestCustomerPasswordReset({
      email: "jane@example.com",
    });

    forgotPassword.mockResolvedValueOnce(null);
    const unknown = await requestCustomerPasswordReset({
      email: "nobody@example.com",
    });

    expect(known).toEqual(unknown);
    expect(known).toEqual({
      ok: true,
      message: CUSTOMER_PASSWORD_RESET_NEUTRAL_MESSAGE,
    });
  });

  it("still returns neutral success when Payload/delivery throws", async () => {
    forgotPassword.mockRejectedValue(new Error("email provider unavailable"));

    await expect(
      requestCustomerPasswordReset({ email: "jane@example.com" })
    ).resolves.toEqual({
      ok: true,
      message: CUSTOMER_PASSWORD_RESET_NEUTRAL_MESSAGE,
    });
  });

  it("rate limits repeated requests per IP without calling Payload", async () => {
    process.env.PASSWORD_RESET_RATE_LIMIT_MAX = "1";
    forgotPassword.mockResolvedValue("reset-token");

    await expect(
      requestCustomerPasswordReset({ email: "jane@example.com" })
    ).resolves.toEqual({
      ok: true,
      message: CUSTOMER_PASSWORD_RESET_NEUTRAL_MESSAGE,
    });

    const limited = await requestCustomerPasswordReset({
      email: "nobody@example.com",
    });
    expect(limited.ok).toBe(false);
    if (!limited.ok) expect(limited.error).toMatch(/too many/i);
    expect(forgotPassword).toHaveBeenCalledTimes(1);
  });

  it("rejects a malformed email without calling Payload", async () => {
    const result = await requestCustomerPasswordReset({
      email: "not-an-email",
    });

    expect(result).toEqual({ ok: false, error: "Enter a valid email." });
    expect(mocks.getPayload).not.toHaveBeenCalled();
    expect(forgotPassword).not.toHaveBeenCalled();
  });
});

describe("resetCustomerPassword", () => {
  it("calls Payload's resetPassword with token and password and drops the session token", async () => {
    resetPassword.mockResolvedValue({
      token: "session-jwt-should-not-leak",
      user: { id: 10 },
    });

    const result = await resetCustomerPassword({
      token: "reset-token",
      password: "newpassword123",
      confirmPassword: "newpassword123",
    });

    expect(resetPassword).toHaveBeenCalledWith({
      collection: "customers",
      data: { token: "reset-token", password: "newpassword123" },
      overrideAccess: true,
    });
    expect(result).toEqual({
      ok: true,
      message: CUSTOMER_PASSWORD_RESET_SUCCESS_MESSAGE,
    });
    expect(JSON.stringify(result)).not.toContain("session-jwt");
  });

  it("surfaces a friendly message for an invalid or expired token", async () => {
    resetPassword.mockRejectedValue(
      Object.assign(new Error("Token is either invalid or has expired."), {
        status: 403,
      })
    );

    const result = await resetCustomerPassword({
      token: "expired-token",
      password: "newpassword123",
      confirmPassword: "newpassword123",
    });

    expect(result).toEqual({
      ok: false,
      code: "invalid_token",
      error: CUSTOMER_PASSWORD_RESET_INVALID_TOKEN_MESSAGE,
    });
  });

  it("surfaces Payload's password validation error", async () => {
    resetPassword.mockRejectedValue(
      Object.assign(new Error("Validation failed"), {
        name: "ValidationError",
        data: { errors: [{ message: "Password too weak" }] },
      })
    );

    const result = await resetCustomerPassword({
      token: "reset-token",
      password: "newpassword123",
      confirmPassword: "newpassword123",
    });

    expect(result).toEqual({
      ok: false,
      code: "validation",
      error: "Password too weak",
    });
  });

  it("rejects a weak password before calling Payload", async () => {
    const result = await resetCustomerPassword({
      token: "reset-token",
      password: "short",
      confirmPassword: "short",
    });

    expect(result).toEqual({
      ok: false,
      code: "validation",
      error: "Password must be at least 8 characters.",
    });
    expect(resetPassword).not.toHaveBeenCalled();
  });

  it("rejects mismatched passwords before calling Payload", async () => {
    const result = await resetCustomerPassword({
      token: "reset-token",
      password: "newpassword123",
      confirmPassword: "different123",
    });

    expect(result).toEqual({
      ok: false,
      code: "validation",
      error: "Passwords do not match.",
    });
    expect(resetPassword).not.toHaveBeenCalled();
  });

  it("rejects a missing token before calling Payload", async () => {
    const result = await resetCustomerPassword({
      token: "",
      password: "newpassword123",
      confirmPassword: "newpassword123",
    });

    expect(result).toEqual({
      ok: false,
      code: "validation",
      error: "This password reset link is missing its token.",
    });
    expect(resetPassword).not.toHaveBeenCalled();
  });
});

describe("verifyCustomerEmail", () => {
  it("marks the customer verified and retains the token for idempotent replay", async () => {
    const token = "raw-token-abc";
    find.mockResolvedValue({
      docs: [
        {
          id: 42,
          email: "jane@example.com",
          name: "Jane Doe",
          emailVerified: false,
          emailVerificationToken: hashEmailVerificationToken(token),
          emailVerificationExpiration: new Date(
            Date.now() + 60_000
          ).toISOString(),
        },
      ],
    });
    update.mockResolvedValue({ id: 42 });

    const result = await verifyCustomerEmail({
      token,
      email: "Jane@Example.com",
    });

    expect(result).toEqual({
      ok: true,
      message: CUSTOMER_EMAIL_VERIFICATION_SUCCESS_MESSAGE,
    });
    expect(find).toHaveBeenCalledWith({
      collection: "customers",
      where: { email: { equals: "jane@example.com" } },
      limit: 1,
      depth: 0,
      overrideAccess: true,
    });
    expect(update).toHaveBeenCalledWith({
      collection: "customers",
      id: 42,
      overrideAccess: true,
      data: {
        emailVerified: true,
      },
    });
  });

  it("rejects an expired token without updating the customer", async () => {
    const token = "raw-token-expired";
    find.mockResolvedValue({
      docs: [
        {
          id: 42,
          email: "jane@example.com",
          emailVerified: false,
          emailVerificationToken: hashEmailVerificationToken(token),
          emailVerificationExpiration: new Date(
            Date.now() - 60_000
          ).toISOString(),
        },
      ],
    });

    const result = await verifyCustomerEmail({
      token,
      email: "jane@example.com",
    });

    expect(result).toEqual({
      ok: false,
      code: "invalid_token",
      error: CUSTOMER_EMAIL_VERIFICATION_INVALID_TOKEN_MESSAGE,
    });
    expect(update).not.toHaveBeenCalled();
  });

  it("returns idempotent success for a replayed link held by an already-verified account", async () => {
    const token = "raw-token";
    find.mockResolvedValue({
      docs: [
        {
          id: 42,
          email: "jane@example.com",
          emailVerified: true,
          emailVerificationToken: hashEmailVerificationToken(token),
          emailVerificationExpiration: new Date(
            Date.now() + 60_000
          ).toISOString(),
        },
      ],
    });

    const result = await verifyCustomerEmail({
      token,
      email: "jane@example.com",
    });

    expect(result).toEqual({
      ok: true,
      message: CUSTOMER_EMAIL_VERIFICATION_SUCCESS_MESSAGE,
    });
    expect(update).not.toHaveBeenCalled();
  });

  it("returns the same neutral error for a cleared token on a verified account", async () => {
    find.mockResolvedValue({
      docs: [
        {
          id: 42,
          email: "jane@example.com",
          emailVerified: true,
          emailVerificationToken: null,
          emailVerificationExpiration: null,
        },
      ],
    });

    const result = await verifyCustomerEmail({
      token: "raw-token",
      email: "jane@example.com",
    });

    expect(result).toEqual({
      ok: false,
      code: "invalid_token",
      error: CUSTOMER_EMAIL_VERIFICATION_INVALID_TOKEN_MESSAGE,
    });
    expect(update).not.toHaveBeenCalled();
  });

  it("rejects a wrong token bound to the email", async () => {
    find.mockResolvedValue({
      docs: [
        {
          id: 42,
          email: "jane@example.com",
          emailVerified: false,
          emailVerificationToken: hashEmailVerificationToken("right-token"),
          emailVerificationExpiration: new Date(
            Date.now() + 60_000
          ).toISOString(),
        },
      ],
    });

    const result = await verifyCustomerEmail({
      token: "wrong-token",
      email: "jane@example.com",
    });

    expect(result).toEqual({
      ok: false,
      code: "invalid_token",
      error: CUSTOMER_EMAIL_VERIFICATION_INVALID_TOKEN_MESSAGE,
    });
    expect(update).not.toHaveBeenCalled();
  });

  it("returns the same neutral error for an unknown email", async () => {
    find.mockResolvedValue({ docs: [] });

    const result = await verifyCustomerEmail({
      token: "raw-token",
      email: "nobody@example.com",
    });

    expect(result).toEqual({
      ok: false,
      code: "invalid_token",
      error: CUSTOMER_EMAIL_VERIFICATION_INVALID_TOKEN_MESSAGE,
    });
    expect(update).not.toHaveBeenCalled();
  });

  it("does not reveal account state for a non-matching token", async () => {
    const neutral = {
      ok: false,
      code: "invalid_token",
      error: CUSTOMER_EMAIL_VERIFICATION_INVALID_TOKEN_MESSAGE,
    };

    find.mockResolvedValueOnce({
      docs: [
        {
          id: 1,
          email: "verified@example.com",
          emailVerified: true,
          emailVerificationToken: hashEmailVerificationToken("real-token"),
          emailVerificationExpiration: new Date(
            Date.now() + 60_000
          ).toISOString(),
        },
      ],
    });
    const verified = await verifyCustomerEmail({
      token: "junk-token",
      email: "verified@example.com",
    });

    find.mockResolvedValueOnce({
      docs: [
        {
          id: 2,
          email: "unverified@example.com",
          emailVerified: false,
          emailVerificationToken: hashEmailVerificationToken("real-token"),
          emailVerificationExpiration: new Date(
            Date.now() + 60_000
          ).toISOString(),
        },
      ],
    });
    const unverified = await verifyCustomerEmail({
      token: "junk-token",
      email: "unverified@example.com",
    });

    find.mockResolvedValueOnce({ docs: [] });
    const unknown = await verifyCustomerEmail({
      token: "junk-token",
      email: "unknown@example.com",
    });

    expect(verified).toEqual(neutral);
    expect(unverified).toEqual(neutral);
    expect(unknown).toEqual(neutral);
    expect(update).not.toHaveBeenCalled();
  });

  it("rejects a missing token before calling Payload", async () => {
    const result = await verifyCustomerEmail({
      token: "",
      email: "jane@example.com",
    });

    expect(result).toEqual({
      ok: false,
      code: "validation",
      error: "This verification link is missing its token.",
    });
    expect(mocks.getPayload).not.toHaveBeenCalled();
  });
});

describe("resendCustomerVerification", () => {
  it("regenerates the token and sends a fresh email for an unverified account", async () => {
    find.mockResolvedValue({
      docs: [
        {
          id: 42,
          email: "jane@example.com",
          name: "Jane Doe",
          emailVerified: false,
        },
      ],
    });
    update.mockResolvedValue({ id: 42 });

    const result = await resendCustomerVerification({
      email: " Jane@Example.COM ",
    });

    expect(result).toEqual({
      ok: true,
      message: CUSTOMER_EMAIL_VERIFICATION_RESEND_NEUTRAL_MESSAGE,
    });
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith({
      collection: "customers",
      id: 42,
      overrideAccess: true,
      data: {
        emailVerificationToken: expect.stringMatching(/^[a-f0-9]{64}$/),
        emailVerificationExpiration: expect.any(String),
      },
    });
    expect(mocks.sendEmail).toHaveBeenCalledTimes(1);
    expect(mocks.sendEmail.mock.calls[0][0].to).toBe("jane@example.com");
  });

  it("is neutral for an unknown email: no update and no send", async () => {
    find.mockResolvedValue({ docs: [] });

    const result = await resendCustomerVerification({
      email: "nobody@example.com",
    });

    expect(result).toEqual({
      ok: true,
      message: CUSTOMER_EMAIL_VERIFICATION_RESEND_NEUTRAL_MESSAGE,
    });
    expect(update).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it("is neutral for an already-verified account: no update and no send", async () => {
    find.mockResolvedValue({
      docs: [
        {
          id: 42,
          email: "jane@example.com",
          name: "Jane Doe",
          emailVerified: true,
        },
      ],
    });

    const result = await resendCustomerVerification({
      email: "jane@example.com",
    });

    expect(result).toEqual({
      ok: true,
      message: CUSTOMER_EMAIL_VERIFICATION_RESEND_NEUTRAL_MESSAGE,
    });
    expect(update).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it("stores the new token only after the verification email is confirmed sent", async () => {
    find.mockResolvedValue({
      docs: [
        {
          id: 42,
          email: "jane@example.com",
          name: "Jane Doe",
          emailVerified: false,
        },
      ],
    });
    update.mockResolvedValue({ id: 42 });

    await resendCustomerVerification({ email: "jane@example.com" });

    expect(mocks.sendEmail.mock.invocationCallOrder[0]).toBeLessThan(
      update.mock.invocationCallOrder[0]
    );
    expect(update).toHaveBeenCalledWith({
      collection: "customers",
      id: 42,
      overrideAccess: true,
      data: {
        emailVerificationToken: expect.stringMatching(/^[a-f0-9]{64}$/),
        emailVerificationExpiration: expect.any(String),
      },
    });
  });

  it("does not rotate the stored token when the verification email fails to send", async () => {
    find.mockResolvedValue({
      docs: [
        {
          id: 42,
          email: "jane@example.com",
          name: "Jane Doe",
          emailVerified: false,
          emailVerificationToken: hashEmailVerificationToken("old-token"),
          emailVerificationExpiration: new Date(
            Date.now() + 60_000
          ).toISOString(),
        },
      ],
    });
    mocks.sendEmail.mockRejectedValue(new Error("provider unavailable"));

    const result = await resendCustomerVerification({
      email: "jane@example.com",
    });

    expect(result).toEqual({
      ok: true,
      message: CUSTOMER_EMAIL_VERIFICATION_RESEND_NEUTRAL_MESSAGE,
    });
    expect(mocks.sendEmail).toHaveBeenCalledTimes(1);
    expect(update).not.toHaveBeenCalled();
  });

  it("returns the same neutral response when Payload/delivery throws", async () => {
    find.mockRejectedValue(new Error("database unavailable"));

    await expect(
      resendCustomerVerification({ email: "jane@example.com" })
    ).resolves.toEqual({
      ok: true,
      message: CUSTOMER_EMAIL_VERIFICATION_RESEND_NEUTRAL_MESSAGE,
    });
  });

  it("rate limits repeated resends per IP without calling Payload", async () => {
    process.env.EMAIL_VERIFICATION_RESEND_RATE_LIMIT_MAX = "1";
    find.mockResolvedValue({
      docs: [
        {
          id: 42,
          email: "jane@example.com",
          name: "Jane Doe",
          emailVerified: false,
        },
      ],
    });
    update.mockResolvedValue({ id: 42 });

    await expect(
      resendCustomerVerification({ email: "jane@example.com" })
    ).resolves.toEqual({
      ok: true,
      message: CUSTOMER_EMAIL_VERIFICATION_RESEND_NEUTRAL_MESSAGE,
    });

    const limited = await resendCustomerVerification({
      email: "jane@example.com",
    });
    expect(limited.ok).toBe(false);
    if (!limited.ok) expect(limited.error).toMatch(/too many/i);
    expect(find).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledTimes(1);
  });

  it("rejects a malformed email without calling Payload", async () => {
    const result = await resendCustomerVerification({
      email: "not-an-email",
    });

    expect(result).toEqual({ ok: false, error: "Enter a valid email." });
    expect(mocks.getPayload).not.toHaveBeenCalled();
  });
});
