// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

async function loadPayloadConfig(env: Record<string, string | undefined>) {
  vi.resetModules();
  for (const key of ["RESEND_API_KEY", "EMAIL_FROM", "PAYLOAD_SERVER_URL"]) {
    vi.stubEnv(key, env[key] ?? "");
  }
  const mod = await import("../../payload.config");
  return mod.default;
}

describe("Payload email adapter config", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("leaves email undefined without RESEND_API_KEY (console adapter fallback)", async () => {
    const config = await loadPayloadConfig({
      PAYLOAD_SERVER_URL: "https://gemprint.ca",
    });
    expect(config.email).toBeUndefined();
    expect(config.serverURL).toBe("https://gemprint.ca");
  }, 30_000);

  it("configures the Resend adapter from RESEND_API_KEY and EMAIL_FROM", async () => {
    const config = await loadPayloadConfig({
      RESEND_API_KEY: "re_test_key",
      EMAIL_FROM: "Gemprint <orders@gemprint.ca>",
      PAYLOAD_SERVER_URL: "https://gemprint.ca",
    });

    expect(typeof config.email).toBe("function");
    const adapter = (
      config.email as unknown as () => Record<string, unknown>
    )();
    expect(adapter.name).toBe("resend-rest");
    expect(adapter.defaultFromAddress).toBe("orders@gemprint.ca");
    expect(adapter.defaultFromName).toBe("Gemprint");
  }, 30_000);

  it("sends a password-reset email through Resend to the site's reset URL", async () => {
    const config = await loadPayloadConfig({
      RESEND_API_KEY: "re_test_key",
      EMAIL_FROM: "Gemprint <orders@gemprint.ca>",
      PAYLOAD_SERVER_URL: "https://gemprint.ca",
    });
    const adapter = (
      config.email as unknown as () => {
        sendEmail: (message: Record<string, unknown>) => Promise<unknown>;
      }
    )();

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ id: "email_123" }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const resetUrl = `${config.serverURL}/admin/reset-password/reset-token`;
    await adapter.sendEmail({
      to: "operator@gemprint.ca",
      subject: "Reset your password",
      html: `<a href="${resetUrl}">${resetUrl}</a>`,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails");
    expect((init.headers as Record<string, string>).Authorization).toBe(
      "Bearer re_test_key"
    );
    const body = JSON.parse(init.body as string);
    expect(body.from).toBe("Gemprint <orders@gemprint.ca>");
    expect(body.to).toBe("operator@gemprint.ca");
    expect(body.subject).toBe("Reset your password");
    expect(body.html).toContain(
      "https://gemprint.ca/admin/reset-password/reset-token"
    );
  }, 30_000);
});
