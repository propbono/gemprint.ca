import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  isStorefrontEnabled: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

vi.mock("@/lib/storefront", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/storefront")>();
  return { ...actual, isStorefrontEnabled: mocks.isStorefrontEnabled };
});

vi.mock("@/actions/account", () => ({
  loginCustomer: vi.fn(),
  requestCustomerPasswordReset: vi.fn(),
  resetCustomerPassword: vi.fn(),
  signupCustomer: vi.fn(),
}));

import ForgotPasswordPage, {
  generateMetadata as forgotMetadata,
} from "@/app/(public)/account/forgot-password/page";
import ResetPasswordPage, {
  generateMetadata as resetMetadata,
} from "@/app/(public)/account/reset-password/page";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.isStorefrontEnabled.mockReturnValue(true);
});

describe("account password-reset pages", () => {
  it("renders the forgot-password page when the storefront is enabled", () => {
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

  it("404s both pages and their metadata when the storefront flag is off", async () => {
    mocks.isStorefrontEnabled.mockReturnValue(false);

    expect(() => ForgotPasswordPage()).toThrow("NEXT_NOT_FOUND");
    expect(() => forgotMetadata()).toThrow("NEXT_NOT_FOUND");
    await expect(
      ResetPasswordPage({
        searchParams: Promise.resolve({ token: "tok123" }),
      })
    ).rejects.toThrow("NEXT_NOT_FOUND");
    expect(() => resetMetadata()).toThrow("NEXT_NOT_FOUND");
  });
});
