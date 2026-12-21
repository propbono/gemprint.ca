import { describe, expect, it } from "vitest";
import {
  generateClaimToken,
  hashClaimToken,
  verifyClaimToken,
} from "./upload-token";

describe("generateClaimToken", () => {
  it("returns a unique 256-bit hex token", () => {
    const a = generateClaimToken();
    const b = generateClaimToken();
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(b).toMatch(/^[0-9a-f]{64}$/);
    expect(a).not.toBe(b);
  });
});

describe("hashClaimToken", () => {
  it("hashes deterministically to a 64-char digest", () => {
    const token = "abc123";
    expect(hashClaimToken(token)).toBe(hashClaimToken(token));
    expect(hashClaimToken(token)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("differs from the raw token", () => {
    const token = generateClaimToken();
    expect(hashClaimToken(token)).not.toBe(token);
  });
});

describe("verifyClaimToken", () => {
  it("accepts the matching token", () => {
    const token = generateClaimToken();
    expect(verifyClaimToken(token, hashClaimToken(token))).toBe(true);
  });

  it("rejects a wrong token", () => {
    const token = generateClaimToken();
    expect(verifyClaimToken("wrong", hashClaimToken(token))).toBe(false);
  });

  it("rejects a malformed or missing stored hash", () => {
    expect(verifyClaimToken(generateClaimToken(), "")).toBe(false);
    expect(verifyClaimToken(generateClaimToken(), "not-a-hash")).toBe(false);
  });
});
