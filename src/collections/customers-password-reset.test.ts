// @vitest-environment node
import { CUSTOMER_PASSWORD_RESET_EXPIRATION_MS } from "@/lib/password-reset";
import { afterEach, describe, expect, it, vi } from "vitest";

type ForgotEmailConfig = {
  expiration?: number;
  generateEmailHTML?: (args: {
    token: string;
    user: { email: string; name?: string };
  }) => Promise<string> | string;
  generateEmailSubject?: (args?: {
    token?: string;
    user?: { email: string; name?: string };
  }) => Promise<string> | string;
};

async function loadCustomersForgotPasswordConfig(
  env: Record<string, string | undefined>
): Promise<ForgotEmailConfig | undefined> {
  vi.resetModules();
  for (const key of ["RESEND_API_KEY", "EMAIL_FROM", "PAYLOAD_SERVER_URL"]) {
    vi.stubEnv(key, env[key] ?? "");
  }
  const mod = await import("../../payload.config");
  const config = (await mod.default) as unknown as {
    collections: {
      slug: string;
      auth?: { forgotPassword?: ForgotEmailConfig };
    }[];
  };
  return config.collections.find((c) => c.slug === "customers")?.auth
    ?.forgotPassword;
}

describe("customers forgot-password email config", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("uses Payload's 1-hour expiry and links our own customer reset page", async () => {
    const forgotPassword = await loadCustomersForgotPasswordConfig({
      PAYLOAD_SERVER_URL: "https://gemprint.ca",
    });

    expect(forgotPassword?.expiration).toBe(
      CUSTOMER_PASSWORD_RESET_EXPIRATION_MS
    );

    const html = await forgotPassword?.generateEmailHTML?.({
      token: "tok123",
      user: { email: "jane@example.com", name: "Jane" },
    });

    expect(typeof html).toBe("string");
    expect(html).toContain(
      "https://gemprint.ca/account/reset-password?token=tok123&amp;email=jane%40example.com"
    );
    expect(html).not.toContain("/admin/reset-password");
    expect(html).not.toContain("/admin");

    const subject = await forgotPassword?.generateEmailSubject?.({
      token: "tok123",
      user: { email: "jane@example.com" },
    });
    expect(subject).toBe("Reset your Gemprint password");
  }, 30_000);
});
