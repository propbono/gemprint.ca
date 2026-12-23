/**
 * Email configuration helpers shared by the Payload email adapter.
 *
 * Payload sends its own transactional emails (starting with the admin
 * `/admin/forgot-password` reset link) through the configured `email` adapter.
 * We use Resend when `RESEND_API_KEY` is present and fall back to Payload's
 * console adapter when it is missing, so local dev, CI and builds without
 * runtime envs still work.
 */

export const DEFAULT_EMAIL_FROM_NAME = "Gemprint";
export const DEFAULT_EMAIL_FROM_ADDRESS = "orders@gemprint.ca";

export type EmailFrom = {
  name: string;
  address: string;
};

export type PayloadEmailConfig = {
  apiKey: string;
  defaultFromAddress: string;
  defaultFromName: string;
};

function isPlausibleAddress(value: string): boolean {
  return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value);
}

/**
 * Parse an `EMAIL_FROM` value in `Name <address>` (or bare `address`) form.
 * Missing or malformed values fall back to the Gemprint defaults so a bad
 * env var never breaks the admin password-reset flow.
 */
export function parseFromAddress(raw: string | null | undefined): EmailFrom {
  const value = (raw ?? "").trim();
  if (!value) {
    return {
      name: DEFAULT_EMAIL_FROM_NAME,
      address: DEFAULT_EMAIL_FROM_ADDRESS,
    };
  }

  const angle = value.match(/^(.*?)\s*<([^<>]+)>\s*$/);
  if (angle) {
    const address = angle[2].trim();
    if (!isPlausibleAddress(address)) {
      return {
        name: DEFAULT_EMAIL_FROM_NAME,
        address: DEFAULT_EMAIL_FROM_ADDRESS,
      };
    }
    const name = angle[1]
      .trim()
      .replace(/^"(.*)"$/, "$1")
      .trim();
    return { name: name || DEFAULT_EMAIL_FROM_NAME, address };
  }

  if (isPlausibleAddress(value)) {
    return { name: DEFAULT_EMAIL_FROM_NAME, address: value };
  }

  return {
    name: DEFAULT_EMAIL_FROM_NAME,
    address: DEFAULT_EMAIL_FROM_ADDRESS,
  };
}

/**
 * The Resend adapter configuration for Payload, or `null` when
 * `RESEND_API_KEY` is unset/blank (Payload then uses its console adapter).
 */
export function payloadEmailConfig(
  env: Record<string, string | undefined> = process.env
): PayloadEmailConfig | null {
  const apiKey = (env.RESEND_API_KEY ?? "").trim();
  if (!apiKey) return null;

  const from = parseFromAddress(env.EMAIL_FROM);
  return {
    apiKey,
    defaultFromAddress: from.address,
    defaultFromName: from.name,
  };
}
