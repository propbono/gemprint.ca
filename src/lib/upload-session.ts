/**
 * Stateless, cross-instance session token for the direct-to-storage artwork
 * upload flow.
 *
 * `init` mints a short-lived HMAC-signed token bound to the storage key it
 * just reserved; `finalize` verifies that token before it will verify or
 * record the uploaded object. Because verification is pure (HMAC over a shared
 * secret, not a process-local Map), `init` and `finalize` can land on different
 * serverless instances and the flow still works — unlike an in-memory pending
 * reservation, which is per instance.
 *
 * The token carries its own expiry, so a finalize that arrives after the upload
 * session lapsed is rejected (and the stored object deleted) on any instance.
 */

import { createHmac, timingSafeEqual } from "node:crypto";

/** Fallback used only when no signing secret is configured (local dev/tests). */
const LOCAL_DEV_SESSION_SECRET = "gemprint-local-dev-upload-session-secret";

/**
 * The shared HMAC key for upload-session tokens. Prefer the dedicated secret;
 * fall back to `PAYLOAD_SECRET` (required in production), then a local-only
 * constant so dev and tests work without any secret configured.
 */
export function resolveUploadSessionSecret(
  env: Record<string, string | undefined> = process.env
): string {
  return (
    env.STOREFRONT_UPLOAD_SIGNING_SECRET ||
    env.PAYLOAD_SECRET ||
    LOCAL_DEV_SESSION_SECRET
  );
}

function sign(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

/**
 * Mint a session token binding `key` to `expiresAt` (epoch ms). The token is
 * opaque to the client: a base64url JSON payload plus an HMAC signature.
 */
export function createUploadSessionToken(
  key: string,
  expiresAt: number,
  secret: string
): string {
  const payload = Buffer.from(
    JSON.stringify({ k: key, e: expiresAt }),
    "utf8"
  ).toString("base64url");
  return `${payload}.${sign(payload, secret)}`;
}

export type UploadSessionVerification = "valid" | "expired" | "invalid";

/**
 * Verify a session token for `key` at `now`. Returns:
 *  - `valid`   — signature matches and the token has not yet expired
 *  - `expired` — signature matches but `expiresAt <= now`
 *  - `invalid` — wrong key, bad signature, malformed payload, or no secret
 */
export function verifyUploadSessionToken(
  token: string,
  key: string,
  now: number,
  secret: string
): UploadSessionVerification {
  if (!secret) return "invalid";

  const dot = token.indexOf(".");
  if (dot <= 0 || dot === token.length - 1) return "invalid";
  const payload = token.slice(0, dot);
  const signature = token.slice(dot + 1);

  const expected = sign(payload, secret);
  const expectedBytes = Buffer.from(expected, "utf8");
  const suppliedBytes = Buffer.from(signature, "utf8");
  if (
    expectedBytes.length !== suppliedBytes.length ||
    !timingSafeEqual(expectedBytes, suppliedBytes)
  ) {
    return "invalid";
  }

  let decoded: string;
  try {
    decoded = Buffer.from(payload, "base64url").toString("utf8");
  } catch {
    return "invalid";
  }
  if (!decoded) return "invalid";

  let parsed: unknown;
  try {
    parsed = JSON.parse(decoded);
  } catch {
    return "invalid";
  }
  if (typeof parsed !== "object" || parsed === null) return "invalid";
  const record = parsed as Record<string, unknown>;
  if (record.k !== key) return "invalid";
  const expiresAt = record.e;
  if (
    typeof expiresAt !== "number" ||
    !Number.isFinite(expiresAt) ||
    expiresAt <= 0
  ) {
    return "invalid";
  }

  return expiresAt <= now ? "expired" : "valid";
}
