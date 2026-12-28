/**
 * Staging-only guard and environment helpers for the E2E suite.
 *
 * These tests exercise the live staging deployment and must NEVER run against
 * production. The guard below is the hard boundary: only the
 * `staging.gemprint.ca` hostname is accepted.
 */

export const STAGING_HOST = "staging.gemprint.ca";

export const DEFAULT_BASE_URL = `https://${STAGING_HOST}`;

/** `E2E_BASE_URL`, defaulting to the staging URL. */
export function resolveBaseUrl(): string {
  const raw = (process.env.E2E_BASE_URL ?? "").trim();
  return raw.length > 0 ? raw : DEFAULT_BASE_URL;
}

/**
 * Hard safety gate: refuse to run against anything but `staging.gemprint.ca`.
 * This runs at config load time, before any test or browser is launched.
 */
export function assertStagingOnly(url: string): void {
  let hostname: string;
  try {
    hostname = new URL(url).hostname.toLowerCase();
  } catch {
    throw new Error(
      `E2E_BASE_URL is not a valid URL (${url}). These tests are staging-only.`
    );
  }
  if (hostname !== STAGING_HOST) {
    throw new Error(
      `Refusing to run the E2E suite against host "${hostname}". These tests are staging-only and must only target ${STAGING_HOST} (never production gemprint.ca).`
    );
  }
}

/** The Vercel Deployment Protection automation bypass token, when configured. */
export function stagingBypassToken(): string | undefined {
  const token = (process.env.E2E_STAGING_BYPASS ?? "").trim();
  return token.length > 0 ? token : undefined;
}

/** A trimmed env value, or `undefined` when unset/blank. */
export function optionalEnv(name: string): string | undefined {
  const value = (process.env[name] ?? "").trim();
  return value.length > 0 ? value : undefined;
}

/**
 * The email-log status the suite expects for customer order emails, mirroring
 * the staging deployment's `ORDER_EMAILS_ENABLED` switch. Set
 * `E2E_ORDER_EMAILS_ENABLED=true` in CI when staging runs with order emails
 * enabled (and `ORDER_EMAIL_REDIRECT_TO` pointed at a test inbox); otherwise
 * the suite expects the `skipped` rows the disabled switch produces.
 */
export function expectedOrderEmailStatus(): "sent" | "skipped" {
  const value = optionalEnv("E2E_ORDER_EMAILS_ENABLED");
  return value === "true" || value === "1" ? "sent" : "skipped";
}
