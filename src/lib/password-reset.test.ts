// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  CUSTOMER_PASSWORD_RESET_EXPIRATION_LABEL,
  buildCustomerPasswordResetEmail,
  buildCustomerPasswordResetEmailForToken,
  buildCustomerResetUrl,
  resolvePublicSiteUrl,
} from "./password-reset";

describe("resolvePublicSiteUrl", () => {
  it("prefers PAYLOAD_SERVER_URL and strips trailing slashes", () => {
    expect(
      resolvePublicSiteUrl({
        PAYLOAD_SERVER_URL: "https://gemprint.ca/",
        NEXT_PUBLIC_BASE_URL: "https://other.example",
      })
    ).toBe("https://gemprint.ca");
  });

  it("falls back to NEXT_PUBLIC_BASE_URL, then localhost", () => {
    expect(
      resolvePublicSiteUrl({
        NEXT_PUBLIC_BASE_URL: "https://preview.gemprint.ca/",
      })
    ).toBe("https://preview.gemprint.ca");
    expect(resolvePublicSiteUrl({})).toBe("http://localhost:3000");
  });
});

describe("buildCustomerResetUrl", () => {
  it("points at our customer reset page with token and encoded email", () => {
    const url = buildCustomerResetUrl({
      siteUrl: "https://gemprint.ca/",
      token: "abc123",
      email: "jane+test@example.com",
    });

    expect(url).toBe(
      "https://gemprint.ca/account/reset-password?token=abc123&email=jane%2Btest%40example.com"
    );
    expect(url).not.toContain("/admin");
  });
});

describe("customer password reset email", () => {
  it("links the public reset URL and calls out the expiry", () => {
    const html = buildCustomerPasswordResetEmail({
      name: "Jane Doe",
      email: "jane@example.com",
      resetUrl:
        "https://gemprint.ca/account/reset-password?token=abc123&email=jane%40example.com",
    });

    expect(html).toContain("Gemprint");
    expect(html).toContain("/account/reset-password?token=abc123");
    expect(html).toContain("jane%40example.com");
    expect(html).not.toContain("/admin");
    expect(html).toContain(CUSTOMER_PASSWORD_RESET_EXPIRATION_LABEL);
    expect(html.toLowerCase()).toContain("once");
  });

  it("escapes user-supplied values", () => {
    const html = buildCustomerPasswordResetEmail({
      name: '<script>alert("x")</script>',
      email: "jane@example.com",
      resetUrl: "https://gemprint.ca/account/reset-password?token=t&email=j",
    });

    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("builds the email from a Payload token using the configured site URL", () => {
    const html = buildCustomerPasswordResetEmailForToken({
      token: "tok123",
      email: "jane@example.com",
      name: "Jane",
      siteUrl: "https://gemprint.ca",
    });

    expect(html).toContain(
      "https://gemprint.ca/account/reset-password?token=tok123&amp;email=jane%40example.com"
    );
    expect(html).not.toContain("/admin/reset-password");
  });
});
