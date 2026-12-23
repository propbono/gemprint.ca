import { describe, expect, it } from "vitest";
import { isHttpUrl, safeTrackingUrl, validateTrackingUrl } from "./tracking";

describe("isHttpUrl", () => {
  it("accepts absolute http(s) URLs", () => {
    expect(isHttpUrl("https://example.com/track")).toBe(true);
    expect(isHttpUrl("http://example.com/track")).toBe(true);
    expect(isHttpUrl("  https://example.com/track  ")).toBe(true);
  });

  it("rejects non-http(s) schemes and malformed values", () => {
    expect(isHttpUrl("javascript:alert(1)")).toBe(false);
    expect(isHttpUrl("data:text/html,<script>alert(1)</script>")).toBe(false);
    expect(isHttpUrl("ftp://example.com")).toBe(false);
    expect(isHttpUrl("example.com/track")).toBe(false);
    expect(isHttpUrl("")).toBe(false);
    expect(isHttpUrl(null)).toBe(false);
    expect(isHttpUrl(undefined)).toBe(false);
  });
});

describe("safeTrackingUrl", () => {
  it("returns the trimmed http(s) URL", () => {
    expect(safeTrackingUrl("  https://example.com/track  ")).toBe(
      "https://example.com/track"
    );
  });

  it("returns null for absent or unsafe URLs", () => {
    expect(safeTrackingUrl(null)).toBeNull();
    expect(safeTrackingUrl("")).toBeNull();
    expect(safeTrackingUrl("javascript:alert(1)")).toBeNull();
  });
});

describe("validateTrackingUrl", () => {
  it("accepts an empty (optional) value", () => {
    expect(validateTrackingUrl(null)).toBe(true);
    expect(validateTrackingUrl(undefined)).toBe(true);
    expect(validateTrackingUrl("")).toBe(true);
    expect(validateTrackingUrl("   ")).toBe(true);
  });

  it("accepts an absolute http(s) URL", () => {
    expect(validateTrackingUrl("https://example.com/track")).toBe(true);
  });

  it("rejects a non-http(s) URL with an explanation", () => {
    expect(validateTrackingUrl("javascript:alert(1)")).toBe(
      "Tracking URL must start with http:// or https://."
    );
    expect(validateTrackingUrl("example.com/track")).toBe(
      "Tracking URL must start with http:// or https://."
    );
    expect(validateTrackingUrl(123)).toBe(
      "Tracking URL must be an http(s) URL."
    );
  });
});
