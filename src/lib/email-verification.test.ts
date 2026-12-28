// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  CUSTOMER_EMAIL_VERIFICATION_EXPIRATION_LABEL,
  buildCustomerVerificationEmail,
  buildCustomerVerificationText,
  buildCustomerVerificationUrl,
  generateEmailVerificationToken,
  hashEmailVerificationToken,
  verifyEmailVerificationToken,
} from "./email-verification";

describe("email verification tokens", () => {
  it("generates a random 256-bit hex token and a matching SHA-256 hash", () => {
    const token = generateEmailVerificationToken();
    expect(token).toMatch(/^[a-f0-9]{64}$/);
    expect(hashEmailVerificationToken(token)).toMatch(/^[a-f0-9]{64}$/);
  });

  it("generates distinct tokens per call", () => {
    expect(generateEmailVerificationToken()).not.toBe(
      generateEmailVerificationToken()
    );
  });

  it("verifies the right token and rejects a wrong or malformed one", () => {
    const token = generateEmailVerificationToken();
    const stored = hashEmailVerificationToken(token);

    expect(verifyEmailVerificationToken(token, stored)).toBe(true);
    expect(verifyEmailVerificationToken("other-token", stored)).toBe(false);
    expect(verifyEmailVerificationToken(token, "not-a-hash")).toBe(false);
    expect(verifyEmailVerificationToken(token, "")).toBe(false);
  });
});

describe("buildCustomerVerificationUrl", () => {
  it("points at the storefront verify page with token and encoded email", () => {
    const url = buildCustomerVerificationUrl({
      siteUrl: "https://gemprint.ca/",
      token: "abc123",
      email: "jane+test@example.com",
    });

    expect(url).toBe(
      "https://gemprint.ca/account/verify-email?token=abc123&email=jane%2Btest%40example.com"
    );
    expect(url).not.toContain("/admin");
  });
});

describe("customer verification email", () => {
  it("links the public verify URL and calls out the expiry", () => {
    const html = buildCustomerVerificationEmail({
      name: "Jane Doe",
      email: "jane@example.com",
      verifyUrl:
        "https://gemprint.ca/account/verify-email?token=abc123&email=jane%40example.com",
    });

    expect(html).toContain("Gemprint");
    expect(html).toContain("/account/verify-email?token=abc123");
    expect(html).toContain("jane%40example.com");
    expect(html).not.toContain("/admin");
    expect(html).toContain(CUSTOMER_EMAIL_VERIFICATION_EXPIRATION_LABEL);
    expect(html.toLowerCase()).toContain("once");
  });

  it("escapes user-supplied values", () => {
    const html = buildCustomerVerificationEmail({
      name: '<script>alert("x")</script>',
      email: "jane@example.com",
      verifyUrl: "https://gemprint.ca/account/verify-email?token=t&email=j",
    });

    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("builds a plain-text fallback with the link and email", () => {
    const text = buildCustomerVerificationText({
      name: "Jane",
      email: "jane@example.com",
      verifyUrl: "https://gemprint.ca/account/verify-email?token=t&email=j",
    });

    expect(text).toContain("jane@example.com");
    expect(text).toContain(
      "https://gemprint.ca/account/verify-email?token=t&email=j"
    );
    expect(text).toContain(CUSTOMER_EMAIL_VERIFICATION_EXPIRATION_LABEL);
  });
});
