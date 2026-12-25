// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  headers: vi.fn(),
  send: vi.fn(),
  constructed: [] as string[],
}));

vi.mock("next/headers", () => ({ headers: mocks.headers }));
vi.mock("resend", () => ({
  Resend: class {
    emails = { send: mocks.send };
    constructor(key: string) {
      mocks.constructed.push(key);
    }
  },
}));

import { resetContactFormRateLimit } from "@/lib/action-rate-limit";
import { sendContactEmail } from "./contact";

const VALID = {
  firstName: "Jane",
  lastName: "Doe",
  email: "jane@example.com",
  phone: "416-555-1234",
  inquiryType: "Flyers",
  referralSource: "Google search",
  message: "Need 500 flyers by Friday",
  sendCopy: false,
  requiredInformation: "",
};

function setClientIp(ip: string): void {
  mocks.headers.mockResolvedValue(
    new Headers({ "x-vercel-forwarded-for": ip })
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.constructed.length = 0;
  mocks.send.mockResolvedValue({ data: { id: "msg_1" }, error: null });
  vi.stubEnv("EMAIL_FROM", "Gemprint <orders@gemprint.ca>");
  vi.stubEnv("EMAIL_TO", "orders@gemprint.ca");
  vi.stubEnv("RESEND_API_KEY", "re_test_key_123456");
  setClientIp("203.0.113.10");
  resetContactFormRateLimit();
});

afterEach(() => {
  vi.unstubAllEnvs();
  process.env.CONTACT_FORM_RATE_LIMIT_MAX = undefined;
  process.env.CONTACT_FORM_RATE_LIMIT_WINDOW_MS = undefined;
  resetContactFormRateLimit();
});

describe("sendContactEmail", () => {
  it("sends the submission as pre-rendered HTML to EMAIL_TO", async () => {
    const result = await sendContactEmail(VALID);

    expect(result).toEqual({ error: null, success: true });
    expect(mocks.constructed).toContain("re_test_key_123456");
    expect(mocks.send).toHaveBeenCalledTimes(1);
    const payload = mocks.send.mock.calls[0][0];
    expect(payload).toMatchObject({
      from: "Gemprint <orders@gemprint.ca>",
      to: "orders@gemprint.ca",
      cc: undefined,
      subject: "New Contact Form Submission",
    });
    expect(payload.html).toContain("Need 500 flyers by Friday");
    expect(payload.html).toContain("Jane Doe");
    expect(payload).not.toHaveProperty("react");
  });

  it("ccs the visitor when they ask for a copy", async () => {
    const result = await sendContactEmail({ ...VALID, sendCopy: true });

    expect(result).toEqual({ error: null, success: true });
    expect(mocks.send.mock.calls[0][0].cc).toBe("jane@example.com");
    expect(mocks.send.mock.calls[0][0].html).toContain(
      "A copy was sent to jane@example.com."
    );
  });

  it("returns the provider error message on failure", async () => {
    mocks.send.mockResolvedValueOnce({
      data: null,
      error: { message: "Invalid `to` field", name: "validation_error" },
    });

    const result = await sendContactEmail(VALID);

    expect(result).toEqual({ error: "Invalid `to` field", success: false });
  });

  it("reports a missing API key without sending", async () => {
    vi.stubEnv("RESEND_API_KEY", "");

    const result = await sendContactEmail(VALID);

    expect(result).toEqual({
      error: "Missing environment variables: RESEND_API_KEY",
      success: false,
    });
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("silently accepts honeypot submissions and rejects invalid input", async () => {
    const honeypot = await sendContactEmail({
      ...VALID,
      requiredInformation: "",
    });
    expect(honeypot).toEqual({ error: null, success: true });
    expect(mocks.send).toHaveBeenCalledTimes(1);

    const invalid = await sendContactEmail({ email: "not-an-email" });
    expect(invalid.success).toBe(false);
    expect(invalid.error).toContain("firstName");
    expect(invalid.error).toContain(
      "email: Please enter a valid email address"
    );
    expect(mocks.send).toHaveBeenCalledTimes(1);
  });

  it("keeps the honeypot silent-success and never calls Resend", async () => {
    const result = await sendContactEmail({
      ...VALID,
      requiredInformation: "I am a bot",
    });

    expect(result).toEqual({ error: null, success: true });
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("rate limits per IP and never calls Resend once the limit is hit", async () => {
    process.env.CONTACT_FORM_RATE_LIMIT_MAX = "2";

    await expect(sendContactEmail(VALID)).resolves.toEqual({
      error: null,
      success: true,
    });
    await expect(sendContactEmail(VALID)).resolves.toEqual({
      error: null,
      success: true,
    });

    const limited = await sendContactEmail(VALID);
    expect(limited.success).toBe(false);
    expect(limited.error).toMatch(/too many/i);
    expect(mocks.send).toHaveBeenCalledTimes(2);

    // A different client IP still has its own budget.
    setClientIp("203.0.113.11");
    await expect(sendContactEmail(VALID)).resolves.toEqual({
      error: null,
      success: true,
    });
  });

  it("rejects an oversized message before calling Resend", async () => {
    const result = await sendContactEmail({
      ...VALID,
      message: "x".repeat(5001),
    });

    expect(result.success).toBe(false);
    expect(result.error).toMatch(/5,000|too long/i);
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("rejects an oversized payload before parsing", async () => {
    const result = await sendContactEmail({
      ...VALID,
      message: "x".repeat(25_000),
    });

    expect(result.success).toBe(false);
    expect(result.error).toMatch(/too long/i);
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("falls back to the bounded unknown bucket when headers are unavailable", async () => {
    process.env.CONTACT_FORM_RATE_LIMIT_MAX = "1";
    mocks.headers.mockRejectedValue(new Error("no request scope"));

    await expect(sendContactEmail(VALID)).resolves.toEqual({
      error: null,
      success: true,
    });
    const second = await sendContactEmail(VALID);
    expect(second.success).toBe(false);
    expect(mocks.send).toHaveBeenCalledTimes(1);
  });
});
