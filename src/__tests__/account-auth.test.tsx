import { AccountAuth } from "@/components/account/account-auth";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockPush, mockRefresh } = vi.hoisted(() => ({
  mockPush: vi.fn(),
  mockRefresh: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush, refresh: mockRefresh }),
}));

vi.mock("@/actions/account", () => ({
  loginCustomer: vi.fn(),
  signupCustomer: vi.fn(),
}));

import { loginCustomer, signupCustomer } from "@/actions/account";

function switchToSignup() {
  fireEvent.click(screen.getByRole("tab", { name: "Create account" }));
}

function fillPasswordFields(password: string, confirm: string) {
  fireEvent.change(screen.getByLabelText("Password (min. 8 characters) *"), {
    target: { value: password },
  });
  fireEvent.change(screen.getByLabelText("Confirm password *"), {
    target: { value: confirm },
  });
}

describe("AccountAuth sign-up", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("toggles the sign-in password visibility and aria state", () => {
    render(<AccountAuth returnTo="/account" />);

    const password = screen.getByLabelText("Password *");
    expect(password).toHaveAttribute("type", "password");

    const show = screen.getByRole("button", { name: "Show password" });
    expect(show).toHaveAttribute("type", "button");
    expect(show).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(show);
    expect(password).toHaveAttribute("type", "text");
    const hide = screen.getByRole("button", { name: "Hide password" });
    expect(hide).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(hide);
    expect(password).toHaveAttribute("type", "password");
    expect(
      screen.getByRole("button", { name: "Show password" })
    ).toHaveAttribute("aria-pressed", "false");
  });

  it("toggles the sign-up password and confirm-password fields", () => {
    render(<AccountAuth returnTo="/account" />);
    switchToSignup();

    const password = screen.getByLabelText("Password (min. 8 characters) *");
    const confirm = screen.getByLabelText("Confirm password *");
    const toggles = screen.getAllByRole("button", { name: "Show password" });
    expect(toggles).toHaveLength(2);

    fireEvent.click(toggles[0]);
    expect(password).toHaveAttribute("type", "text");
    expect(confirm).toHaveAttribute("type", "password");

    fireEvent.click(toggles[1]);
    expect(confirm).toHaveAttribute("type", "text");
    expect(
      screen.getAllByRole("button", { name: "Hide password" })
    ).toHaveLength(2);
  });

  it("shows a confirm-password field on the sign-up form", () => {
    render(<AccountAuth returnTo="/account" />);

    switchToSignup();

    const confirm = screen.getByLabelText("Confirm password *");
    expect(confirm).toHaveAttribute("type", "password");
    expect(confirm).toHaveAttribute("aria-required", "true");
  });

  it("rejects mismatched passwords before submitting", async () => {
    render(<AccountAuth returnTo="/account" />);
    switchToSignup();

    fireEvent.change(screen.getByLabelText("Name *"), {
      target: { value: "Test User" },
    });
    fireEvent.change(screen.getByLabelText("Email *"), {
      target: { value: "test@example.com" },
    });
    fillPasswordFields("password123", "different123");

    fireEvent.click(screen.getByRole("button", { name: "Create account" }));

    expect(
      await screen.findByText("Passwords do not match.")
    ).toBeInTheDocument();
    expect(signupCustomer).not.toHaveBeenCalled();
  });

  it("signs in through the server action and follows returnTo", async () => {
    vi.mocked(loginCustomer).mockResolvedValue({ ok: true });

    render(<AccountAuth returnTo="/checkout" />);

    fireEvent.change(screen.getByLabelText("Email *"), {
      target: { value: "test@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Password *"), {
      target: { value: "password123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    await waitFor(() => {
      expect(loginCustomer).toHaveBeenCalledWith({
        email: "test@example.com",
        password: "password123",
      });
    });
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/checkout"));
  });

  it("shows the server action's sign-in error", async () => {
    vi.mocked(loginCustomer).mockResolvedValue({
      ok: false,
      error: "The email or password provided is incorrect.",
    });

    render(<AccountAuth returnTo="/account" />);

    fireEvent.change(screen.getByLabelText("Email *"), {
      target: { value: "test@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Password *"), {
      target: { value: "wrong-password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The email or password provided is incorrect."
    );
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("submits the sign-up without the confirm-password field when they match", async () => {
    vi.mocked(signupCustomer).mockResolvedValue({ ok: true });
    vi.mocked(loginCustomer).mockResolvedValue({ ok: true });

    render(<AccountAuth returnTo="/checkout" />);
    switchToSignup();

    fireEvent.change(screen.getByLabelText("Name *"), {
      target: { value: "Test User" },
    });
    fireEvent.change(screen.getByLabelText("Company (optional)"), {
      target: { value: "Acme" },
    });
    fireEvent.change(screen.getByLabelText("Email *"), {
      target: { value: "test@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Phone (optional)"), {
      target: { value: "4165551234" },
    });
    fillPasswordFields("password123", "password123");

    fireEvent.click(screen.getByRole("button", { name: "Create account" }));

    await waitFor(() => {
      expect(signupCustomer).toHaveBeenCalledWith({
        name: "Test User",
        company: "Acme",
        email: "test@example.com",
        phone: "4165551234",
        password: "password123",
      });
    });

    await waitFor(() => {
      expect(loginCustomer).toHaveBeenCalledWith({
        email: "test@example.com",
        password: "password123",
      });
    });
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/checkout"));
  });
});

describe("AccountAuth header session sync", () => {
  it("notifies the header when signing in (same-pathname auth update)", async () => {
    const { ACCOUNT_CHANGED_EVENT } = await import("@/lib/account-events");
    const onChanged = vi.fn();
    window.addEventListener(ACCOUNT_CHANGED_EVENT, onChanged);
    vi.mocked(loginCustomer).mockResolvedValue({ ok: true });
    mockPush.mockClear();

    render(<AccountAuth returnTo="/account" />);
    fireEvent.change(screen.getByLabelText(/email/i), {
      target: { value: "jane@example.com" },
    });
    fireEvent.change(screen.getByLabelText(/^Password/i), {
      target: { value: "secret123" },
    });
    fireEvent.submit(
      screen
        .getByRole("button", { name: "Sign in" })
        .closest("form") as HTMLFormElement
    );

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/account"));
    expect(onChanged).toHaveBeenCalledTimes(1);
    window.removeEventListener(ACCOUNT_CHANGED_EVENT, onChanged);
  });
});
