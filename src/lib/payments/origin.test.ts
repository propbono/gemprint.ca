import { describe, expect, it } from "vitest";
import { paymentRequestOrigin } from "./origin";

describe("paymentRequestOrigin", () => {
  it("uses the Preview branch URL on Vercel Preview deployments", () => {
    expect(
      paymentRequestOrigin({
        VERCEL_ENV: "preview",
        VERCEL_BRANCH_URL: "gemprint-git-paypal-preview.vercel.app",
        VERCEL_URL: "gemprint-abc123.vercel.app",
        NEXT_PUBLIC_BASE_URL: "https://gemprint.ca",
      })
    ).toBe("https://gemprint-git-paypal-preview.vercel.app");
  });

  it("falls back to VERCEL_URL on Preview when the branch alias is absent", () => {
    expect(
      paymentRequestOrigin({
        VERCEL_ENV: "preview",
        VERCEL_URL: "gemprint-abc123.vercel.app",
        NEXT_PUBLIC_BASE_URL: "https://gemprint.ca",
      })
    ).toBe("https://gemprint-abc123.vercel.app");
  });

  it("normalizes a Vercel host that carries a scheme or trailing slash", () => {
    expect(
      paymentRequestOrigin({
        VERCEL_ENV: "preview",
        VERCEL_BRANCH_URL: "https://gemprint-git-foo.vercel.app/",
        NEXT_PUBLIC_BASE_URL: "https://gemprint.ca",
      })
    ).toBe("https://gemprint-git-foo.vercel.app");
  });

  it("ignores malformed Vercel hosts and falls back to the base URL", () => {
    expect(
      paymentRequestOrigin({
        VERCEL_ENV: "preview",
        VERCEL_BRANCH_URL: "https://evil.example/path?x=1",
        VERCEL_URL: "bad host!",
        NEXT_PUBLIC_BASE_URL: "https://gemprint.ca",
      })
    ).toBe("https://gemprint.ca");
  });

  it("keeps the canonical Production URL on Vercel Production", () => {
    expect(
      paymentRequestOrigin({
        VERCEL_ENV: "production",
        VERCEL_BRANCH_URL: "gemprint-git-main.vercel.app",
        VERCEL_URL: "gemprint-xyz.vercel.app",
        NEXT_PUBLIC_BASE_URL: "https://gemprint.ca",
      })
    ).toBe("https://gemprint.ca");
  });

  it("defaults Production to https://gemprint.ca when NEXT_PUBLIC_BASE_URL is unset", () => {
    expect(paymentRequestOrigin({ VERCEL_ENV: "production" })).toBe(
      "https://gemprint.ca"
    );
  });

  it("uses NEXT_PUBLIC_BASE_URL locally and strips a trailing slash", () => {
    expect(
      paymentRequestOrigin({ NEXT_PUBLIC_BASE_URL: "http://localhost:3000/" })
    ).toBe("http://localhost:3000");
    expect(paymentRequestOrigin({})).toBeUndefined();
    expect(
      paymentRequestOrigin({
        VERCEL_ENV: "development",
        VERCEL_URL: "gemprint-abc123.vercel.app",
        NEXT_PUBLIC_BASE_URL: "http://localhost:3000",
      })
    ).toBe("http://localhost:3000");
  });
});
