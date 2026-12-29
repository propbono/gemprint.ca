import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  useRouter: () => ({ prefetch: () => {} }),
}));

vi.mock("@/actions/account", () => ({
  loginCustomer: vi.fn(),
  requestCustomerPasswordReset: vi.fn(),
  resetCustomerPassword: vi.fn(),
  signupCustomer: vi.fn(),
}));

import ForgotPasswordPage from "@/app/(public)/account/forgot-password/page";
import ResetPasswordPage from "@/app/(public)/account/reset-password/page";

describe("account password-reset pages", () => {
  it("renders the forgot-password page", () => {
    render(<ForgotPasswordPage />);

    expect(
      screen.getByRole("heading", { name: "Forgot password" })
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Email *")).toBeInTheDocument();
  });

  it("renders the reset-password page with the token from the query", async () => {
    const element = await ResetPasswordPage({
      searchParams: Promise.resolve({
        token: "tok123",
        email: "jane@example.com",
      }),
    });
    render(element);

    expect(
      screen.getByRole("heading", { name: "Reset password" })
    ).toBeInTheDocument();
    expect(screen.getByText("jane@example.com")).toBeInTheDocument();
    expect(
      screen.getByLabelText("New password (min. 8 characters) *")
    ).toBeInTheDocument();
  });

  it("shows a friendly error when the reset link has no token", async () => {
    const element = await ResetPasswordPage({
      searchParams: Promise.resolve({}),
    });
    render(element);

    expect(screen.getByRole("alert")).toHaveTextContent("missing its token");
    expect(
      screen.getByRole("link", { name: "Request a new reset link" })
    ).toHaveAttribute("href", "/account/forgot-password");
  });
});
