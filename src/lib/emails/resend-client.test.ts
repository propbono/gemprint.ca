// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  send: vi.fn(),
  constructed: [] as string[],
}));

vi.mock("resend", () => ({
  Resend: class {
    emails = { send: mocks.send };
    constructor(key: string) {
      mocks.constructed.push(key);
    }
  },
}));

import {
  orderEmailDeliveryAddress,
  orderEmailRedirectTarget,
  orderEmailsEnabled,
  sanitizeEmailError,
  sendEmail,
} from "./resend-client";

const BASE_ENV = {
  RESEND_API_KEY: "re_test_key_123456",
  EMAIL_FROM: "Gemprint <orders@gemprint.ca>",
  EMAIL_TO: "orders@gemprint.ca",
};

const INPUT = {
  to: "amina@harbourline.example",
  subject: "Order GEM-1530 received",
  html: "<p>Hello</p>",
  text: "Hello",
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.constructed.length = 0;
});

describe("orderEmailsEnabled", () => {
  it("defaults to on and disables only for false / 0", () => {
    expect(orderEmailsEnabled({})).toBe(true);
    expect(orderEmailsEnabled({ ORDER_EMAILS_ENABLED: "" })).toBe(true);
    expect(orderEmailsEnabled({ ORDER_EMAILS_ENABLED: "true" })).toBe(true);
    expect(orderEmailsEnabled({ ORDER_EMAILS_ENABLED: "1" })).toBe(true);
    expect(orderEmailsEnabled({ ORDER_EMAILS_ENABLED: "false" })).toBe(false);
    expect(orderEmailsEnabled({ ORDER_EMAILS_ENABLED: " FALSE " })).toBe(false);
    expect(orderEmailsEnabled({ ORDER_EMAILS_ENABLED: "0" })).toBe(false);
  });

  it("forces off on non-develop preview deployments even when the flag is on", () => {
    const previewEnv = {
      ORDER_EMAILS_ENABLED: "true",
      VERCEL_ENV: "preview",
      VERCEL_GIT_COMMIT_REF: "fm/preview-origin",
    };
    expect(orderEmailsEnabled(previewEnv)).toBe(false);
    expect(
      orderEmailsEnabled({ ...previewEnv, VERCEL_GIT_COMMIT_REF: "develop" })
    ).toBe(true);
    expect(
      orderEmailsEnabled({ ...previewEnv, VERCEL_ENV: "production" })
    ).toBe(true);
  });
});

describe("orderEmailRedirectTarget", () => {
  it("is null when unset, blank or whitespace", () => {
    expect(orderEmailRedirectTarget({})).toBeNull();
    expect(
      orderEmailRedirectTarget({ ORDER_EMAIL_REDIRECT_TO: "" })
    ).toBeNull();
    expect(
      orderEmailRedirectTarget({ ORDER_EMAIL_REDIRECT_TO: "   " })
    ).toBeNull();
  });

  it("trims and returns the configured target", () => {
    expect(
      orderEmailRedirectTarget({
        ORDER_EMAIL_REDIRECT_TO: " delivered@resend.dev ",
      })
    ).toBe("delivered@resend.dev");
  });
});

describe("orderEmailDeliveryAddress", () => {
  it("keeps the intended recipient when no redirect is set", () => {
    expect(orderEmailDeliveryAddress("amina@harbourline.example", {})).toBe(
      "amina@harbourline.example"
    );
  });

  it("swaps in the redirect target when set", () => {
    expect(
      orderEmailDeliveryAddress("amina@harbourline.example", {
        ORDER_EMAIL_REDIRECT_TO: "delivered@resend.dev",
      })
    ).toBe("delivered@resend.dev");
  });
});

describe("sendEmail", () => {
  it("skips without constructing the Resend client when RESEND_API_KEY is missing", async () => {
    const result = await sendEmail(INPUT, { env: { EMAIL_FROM: "x" } });
    expect(result).toEqual({
      ok: false,
      skipped: true,
      error: "RESEND_API_KEY not set",
    });
    expect(mocks.constructed).toHaveLength(0);
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("skips when ORDER_EMAILS_ENABLED is off even with a key", async () => {
    const result = await sendEmail(INPUT, {
      env: { ...BASE_ENV, ORDER_EMAILS_ENABLED: "false" },
    });
    expect(result).toMatchObject({ ok: false, skipped: true });
    expect(mocks.constructed).toHaveLength(0);
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("skips on a non-develop preview deployment even with the flag on", async () => {
    const result = await sendEmail(INPUT, {
      env: {
        ...BASE_ENV,
        ORDER_EMAILS_ENABLED: "true",
        VERCEL_ENV: "preview",
        VERCEL_GIT_COMMIT_REF: "fm/preview-origin",
      },
    });
    expect(result).toMatchObject({ ok: false, skipped: true });
    expect(mocks.constructed).toHaveLength(0);
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("sends through Resend with the Gemprint From and Reply-To", async () => {
    mocks.send.mockResolvedValueOnce({ data: { id: "msg_1" }, error: null });
    const result = await sendEmail(
      { ...INPUT, replyTo: "reply@gemprint.ca" },
      { env: BASE_ENV }
    );

    expect(result).toEqual({ ok: true, providerId: "msg_1" });
    expect(mocks.constructed).toEqual(["re_test_key_123456"]);
    expect(mocks.send).toHaveBeenCalledWith({
      from: "Gemprint <orders@gemprint.ca>",
      to: INPUT.to,
      subject: INPUT.subject,
      html: INPUT.html,
      text: INPUT.text,
      replyTo: "reply@gemprint.ca",
    });
  });

  it("defaults Reply-To to EMAIL_TO", async () => {
    mocks.send.mockResolvedValueOnce({ data: { id: "msg_2" }, error: null });
    await sendEmail(INPUT, { env: BASE_ENV });
    expect(mocks.send.mock.calls[0][0].replyTo).toBe("orders@gemprint.ca");
  });

  it("returns a sanitized failure for provider errors and rejections", async () => {
    mocks.send.mockResolvedValueOnce({
      data: null,
      error: { message: "rejected bearer https://wave.example/pdf?token=abc" },
    });
    const providerError = await sendEmail(INPUT, { env: BASE_ENV });
    expect(providerError.ok).toBe(false);
    if (providerError.ok) return;
    expect(providerError.error).toContain("[link]");
    expect(providerError.error).not.toContain("wave.example");

    mocks.send.mockRejectedValueOnce(new Error("network down"));
    const rejection = await sendEmail(INPUT, { env: BASE_ENV });
    expect(rejection).toEqual({ ok: false, error: "network down" });
  });

  it("times out slow sends instead of hanging", async () => {
    mocks.send.mockImplementationOnce(() => new Promise(() => ({}) as never));
    const result = await sendEmail(INPUT, { env: BASE_ENV, timeoutMs: 10 });
    expect(result).toEqual({ ok: false, error: "email send timed out" });
  });
});

describe("sanitizeEmailError", () => {
  it("redacts URLs, bearer tokens and Resend keys", () => {
    const cleaned = sanitizeEmailError(
      "failed https://wave.example/pdf/a.pdf?token=t Bearer topsecret re_abcdef123456"
    );
    expect(cleaned).not.toContain("wave.example");
    expect(cleaned).not.toContain("topsecret");
    expect(cleaned).not.toContain("re_abcdef123456");
    expect(cleaned).toContain("[link]");
  });

  it("caps long messages", () => {
    expect(sanitizeEmailError("x".repeat(1000)).length).toBeLessThanOrEqual(
      300
    );
  });
});
