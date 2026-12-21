import { describe, expect, it } from "vitest";
import {
  createUploadSessionToken,
  resolveUploadSessionSecret,
  verifyUploadSessionToken,
} from "./upload-session";

const KEY = "print-files/2026/12/abc-123.pdf";
const NOW = 1_700_000_000_000;

describe("upload session token", () => {
  it("round-trips a valid token for the same key before expiry", () => {
    const secret = resolveUploadSessionSecret({
      STOREFRONT_UPLOAD_SIGNING_SECRET: "s3cret",
    });
    const token = createUploadSessionToken(KEY, NOW + 60_000, secret);
    expect(verifyUploadSessionToken(token, KEY, NOW, secret)).toBe("valid");
  });

  it("reports expired once the token's timestamp has passed", () => {
    const secret = resolveUploadSessionSecret({
      STOREFRONT_UPLOAD_SIGNING_SECRET: "s3cret",
    });
    const token = createUploadSessionToken(KEY, NOW, secret);
    expect(verifyUploadSessionToken(token, KEY, NOW + 1, secret)).toBe(
      "expired"
    );
  });

  it("rejects a token signed with a different secret", () => {
    const token = createUploadSessionToken(KEY, NOW + 60_000, "secret-a");
    expect(verifyUploadSessionToken(token, KEY, NOW, "secret-b")).toBe(
      "invalid"
    );
  });

  it("rejects a token bound to a different storage key", () => {
    const secret = "s3cret";
    const token = createUploadSessionToken(KEY, NOW + 60_000, secret);
    expect(
      verifyUploadSessionToken(
        token,
        "print-files/2026/12/other.pdf",
        NOW,
        secret
      )
    ).toBe("invalid");
  });

  it("rejects malformed and empty tokens", () => {
    const secret = "s3cret";
    expect(verifyUploadSessionToken("", KEY, NOW, secret)).toBe("invalid");
    expect(verifyUploadSessionToken("garbage", KEY, NOW, secret)).toBe(
      "invalid"
    );
    expect(verifyUploadSessionToken("a.b", KEY, NOW, secret)).toBe("invalid");
  });

  it("rejects tokens when no secret is configured", () => {
    const token = createUploadSessionToken(KEY, NOW + 60_000, "whatever");
    expect(verifyUploadSessionToken(token, KEY, NOW, "")).toBe("invalid");
  });
});
