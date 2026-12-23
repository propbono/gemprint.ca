// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getPayload: vi.fn(),
}));

vi.mock("payload", async (importOriginal) => {
  const actual = await importOriginal<typeof import("payload")>();
  return { ...actual, getPayload: mocks.getPayload };
});

import {
  CUSTOMER_PASSWORD_RESET_INVALID_TOKEN_MESSAGE,
  CUSTOMER_PASSWORD_RESET_NEUTRAL_MESSAGE,
  CUSTOMER_PASSWORD_RESET_SUCCESS_MESSAGE,
} from "@/lib/password-reset";
import { requestCustomerPasswordReset, resetCustomerPassword } from "./account";

const forgotPassword = vi.fn();
const resetPassword = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getPayload.mockResolvedValue({ forgotPassword, resetPassword });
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
