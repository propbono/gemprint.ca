import {
  CUSTOMER_PASSWORD_RESET_INVALID_TOKEN_MESSAGE,
  CUSTOMER_PASSWORD_RESET_NEUTRAL_MESSAGE,
  CUSTOMER_PASSWORD_RESET_SUCCESS_MESSAGE,
} from "@/lib/password-reset";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requestCustomerPasswordReset: vi.fn(),
  resetCustomerPassword: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

vi.mock("@/actions/account", () => ({
  loginCustomer: vi.fn(),
  requestCustomerPasswordReset: mocks.requestCustomerPasswordReset,
  resetCustomerPassword: mocks.resetCustomerPassword,
  signupCustomer: vi.fn(),
}));

import { AccountAuth } from "./account-auth";
import { ForgotPasswordForm } from "./forgot-password-form";
import { ResetPasswordForm } from "./reset-password-form";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("account sign-in forgot-password link", () => {
  it("links to the customer forgot-password page", () => {
    render(<AccountAuth returnTo="/account" />);

    expect(
      screen.getByRole("link", { name: "Forgot password?" })
    ).toHaveAttribute("href", "/account/forgot-password");
  });
});

describe("ForgotPasswordForm", () => {
  it("validates the email before submitting", async () => {
    render(<ForgotPasswordForm />);

    fireEvent.change(screen.getByLabelText("Email *"), {
      target: { value: "not-an-email" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send reset link" }));

    expect(await screen.findByText("Enter a valid email.")).toBeInTheDocument();
    expect(mocks.requestCustomerPasswordReset).not.toHaveBeenCalled();
  });

  it("submits the email and shows the neutral confirmation", async () => {
    mocks.requestCustomerPasswordReset.mockResolvedValue({
      ok: true,
      message: CUSTOMER_PASSWORD_RESET_NEUTRAL_MESSAGE,
    });

    render(<ForgotPasswordForm />);
    fireEvent.change(screen.getByLabelText("Email *"), {
      target: { value: "jane@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send reset link" }));

    await waitFor(() => {
      expect(mocks.requestCustomerPasswordReset).toHaveBeenCalledWith({
        email: "jane@example.com",
      });
    });
    expect(await screen.findByRole("status")).toHaveTextContent(
      CUSTOMER_PASSWORD_RESET_NEUTRAL_MESSAGE
    );
    expect(
      screen.getByRole("link", { name: "Back to sign in" })
    ).toHaveAttribute("href", "/account");
  });

  it("shows the action error", async () => {
    mocks.requestCustomerPasswordReset.mockResolvedValue({
      ok: false,
      error: "Enter a valid email.",
    });

    render(<ForgotPasswordForm />);
    fireEvent.change(screen.getByLabelText("Email *"), {
      target: { value: "jane@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send reset link" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Enter a valid email."
    );
  });
});

describe("ResetPasswordForm", () => {
  it("shows a friendly error when the token is missing", () => {
    render(<ResetPasswordForm email="jane@example.com" />);

    expect(screen.getByRole("alert")).toHaveTextContent("missing its token");
    expect(
      screen.getByRole("link", { name: "Request a new reset link" })
    ).toHaveAttribute("href", "/account/forgot-password");
  });

  it("rejects mismatched passwords before calling the action", async () => {
    render(<ResetPasswordForm token="tok" email="jane@example.com" />);

    fireEvent.change(
      screen.getByLabelText("New password (min. 8 characters) *"),
      { target: { value: "newpassword123" } }
    );
    fireEvent.change(screen.getByLabelText("Confirm new password *"), {
      target: { value: "different123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Reset password" }));

    expect(
      await screen.findByText("Passwords do not match.")
    ).toBeInTheDocument();
    expect(mocks.resetCustomerPassword).not.toHaveBeenCalled();
  });

  it("rejects a weak password before calling the action", async () => {
    render(<ResetPasswordForm token="tok" />);

    fireEvent.change(
      screen.getByLabelText("New password (min. 8 characters) *"),
      { target: { value: "short" } }
    );
    fireEvent.change(screen.getByLabelText("Confirm new password *"), {
      target: { value: "short" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Reset password" }));

    expect(
      await screen.findByText("Password must be at least 8 characters.")
    ).toBeInTheDocument();
    expect(mocks.resetCustomerPassword).not.toHaveBeenCalled();
  });

  it("submits token + password and shows the success message", async () => {
    mocks.resetCustomerPassword.mockResolvedValue({
      ok: true,
      message: CUSTOMER_PASSWORD_RESET_SUCCESS_MESSAGE,
    });

    render(<ResetPasswordForm token="tok" email="jane@example.com" />);

    fireEvent.change(
      screen.getByLabelText("New password (min. 8 characters) *"),
      { target: { value: "newpassword123" } }
    );
    fireEvent.change(screen.getByLabelText("Confirm new password *"), {
      target: { value: "newpassword123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Reset password" }));

    await waitFor(() => {
      expect(mocks.resetCustomerPassword).toHaveBeenCalledWith({
        token: "tok",
        password: "newpassword123",
        confirmPassword: "newpassword123",
      });
    });
    expect(await screen.findByRole("status")).toHaveTextContent(
      CUSTOMER_PASSWORD_RESET_SUCCESS_MESSAGE
    );
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      "/account"
    );
  });

  it("shows a clear error and a new-link CTA for an invalid token", async () => {
    mocks.resetCustomerPassword.mockResolvedValue({
      ok: false,
      code: "invalid_token",
      error: CUSTOMER_PASSWORD_RESET_INVALID_TOKEN_MESSAGE,
    });

    render(<ResetPasswordForm token="expired" />);

    fireEvent.change(
      screen.getByLabelText("New password (min. 8 characters) *"),
      { target: { value: "newpassword123" } }
    );
    fireEvent.change(screen.getByLabelText("Confirm new password *"), {
      target: { value: "newpassword123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Reset password" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      CUSTOMER_PASSWORD_RESET_INVALID_TOKEN_MESSAGE
    );
    expect(
      screen.getByRole("link", { name: "Request a new reset link" })
    ).toHaveAttribute("href", "/account/forgot-password");
  });
});
