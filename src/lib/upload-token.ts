/**
 * Server-only ownership tokens for artwork uploads.
 *
 * `finalize` returns a random, unguessable token to the uploader; only a hash
 * of that token is stored on the `print-files` record (`claimToken`). At
 * checkout the server re-hashes the token the cart supplies and compares it
 * against the stored hash, so a customer can no longer attach someone else's
 * artwork by guessing a sequential record id.
 *
 * This module imports `node:crypto` and must never be bundled into a client
 * component — import it from server routes/actions only.
 */

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/** 256 bits of randomness — comfortably above the 128-bit minimum. */
const TOKEN_BYTES = 32;

/** A random, opaque ownership token returned to the uploader at finalize. */
export function generateClaimToken(): string {
  return randomBytes(TOKEN_BYTES).toString("hex");
}

/** SHA-256 hex digest of a claim token — what gets stored on the record. */
export function hashClaimToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * Constant-time comparison of a supplied token against the stored hash.
 * Returns `false` (rather than throwing) when the stored value is not a valid
 * 64-character digest, e.g. a legacy record that predates the token field.
 */
export function verifyClaimToken(token: string, storedHash: string): boolean {
  const expected = Buffer.from(hashClaimToken(token), "utf8");
  const actual = Buffer.from(storedHash, "utf8");
  if (expected.length !== actual.length) return false;
  return timingSafeEqual(expected, actual);
}
