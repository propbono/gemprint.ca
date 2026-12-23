// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getPayload: vi.fn(),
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
}));

import {
  CUSTOMER_AUTH_COOKIE_NAME,
  CUSTOMER_AUTH_TOKEN_EXPIRATION_SECONDS,
} from "@/lib/customer-session";
import {
  CUSTOMER_PASSWORD_RESET_INVALID_TOKEN_MESSAGE,
  CUSTOMER_PASSWORD_RESET_NEUTRAL_MESSAGE,
  CUSTOMER_PASSWORD_RESET_SUCCESS_MESSAGE,
} from "@/lib/password-reset";
import {
  loginCustomer,
  logoutCustomer,
  requestCustomerPasswordReset,
  resetCustomerPassword,
} from "./account";

const forgotPassword = vi.fn();
const resetPassword = vi.fn();
const login = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getPayload.mockResolvedValue({ forgotPassword, resetPassword, login });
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
