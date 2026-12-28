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

const SITE_URL = "https://gemprint.ca";
const LOGO_URL = `${SITE_URL}/images/gemprint-logo-email.png`;
const VERIFY_URL =
  "https://gemprint.ca/account/verify-email?token=abc123&email=jane%40example.com";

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
  it("renders through the shared branded layout with the verify link and expiry", () => {
    const html = buildCustomerVerificationEmail({
      siteUrl: SITE_URL,
      name: "Jane Doe",
      email: "jane@example.com",
      verifyUrl: VERIFY_URL,
    });

    // Shared layout chrome: hosted logo header, cyan bar, 600px card, footer.
    expect(html).toContain(`src="${LOGO_URL}"`);
    expect(html).toContain(`href="${SITE_URL}"`);
    expect(html).toContain("#00aeef");
    expect(html).toContain('width="600"');
    expect(html).toContain("Gemprint");
    expect(html).toContain("315-2 Lambertlodge Ave, Toronto, ON M6G 3Y9");
    expect(html).toContain("orders@gemprint.ca");
    expect(html).toContain("+1-416-666-1676");

    // Heading, body, branded button, fallback link and expiry copy.
    expect(html).toContain(">Verify your email</h1>");
    expect(html).toContain("Hi Jane Doe,");
    expect(html).toContain("jane@example.com");
    expect(html).toContain("finish setting up your Gemprint account");
    expect(html).toContain(`<a href="${VERIFY_URL.replace(/&/g, "&amp;")}"`);
    expect(html).toContain(">Verify email</a>");
    expect(html).toContain(
      `copy and paste this link into your browser:<br /><a href="${VERIFY_URL.replace(/&/g, "&amp;")}"`
    );
    expect(html).toContain("jane%40example.com");
    expect(html).not.toContain("/admin");
    expect(html).toContain(CUSTOMER_EMAIL_VERIFICATION_EXPIRATION_LABEL);
    expect(html.toLowerCase()).toContain("once");
    expect(html).toContain("safely ignore this email");
  });

  it("escapes user-supplied values", () => {
    const html = buildCustomerVerificationEmail({
      siteUrl: SITE_URL,
      name: '<script>alert("x")</script>',
      email: "jane@example.com",
      verifyUrl: "https://gemprint.ca/account/verify-email?token=t&email=j",
    });

    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    // The URL's `&` must be escaped inside the href attribute.
    expect(html).toContain(
      'href="https://gemprint.ca/account/verify-email?token=t&amp;email=j"'
    );
  });

  it("builds the plain-text alternative from the same layout result", () => {
    const args = {
      siteUrl: SITE_URL,
      name: "Jane",
      email: "jane@example.com",
      verifyUrl: VERIFY_URL,
    };
    const text = buildCustomerVerificationText(args);
    const html = buildCustomerVerificationEmail(args);

    expect(text).toContain("Gemprint");
    expect(text).toContain(LOGO_URL);
    expect(text).toContain("Verify your email");
    expect(text).toContain("jane@example.com");
    expect(text).toContain(VERIFY_URL);
    expect(text).toContain(CUSTOMER_EMAIL_VERIFICATION_EXPIRATION_LABEL);
    expect(text).toContain("315-2 Lambertlodge Ave, Toronto, ON M6G 3Y9");
    expect(text).toContain("safely ignore this email");
    expect(text).not.toContain("<a href=");
    // HTML and text are rendered from one layout pass for the same inputs.
    expect(html).toContain("Verify your email");
  });
});
