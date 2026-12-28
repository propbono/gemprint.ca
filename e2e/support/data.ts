import { optionalEnv } from "./env";

/**
 * Unique per-run test data helpers. Every run creates its own email/name so
 * tests never depend on (or collide with) existing staging records.
 */

let sequence = 0;

function nextSequence(): number {
  sequence += 1;
  return sequence;
}

/** A short, run-unique token (timestamp + sequence + randomness). */
export function uniqueToken(): string {
  const random = Math.random().toString(36).slice(2, 8);
  return `e2e-${Date.now()}-${nextSequence()}-${random}`;
}

/**
 * A unique but well-formed customer email. `example.com` is intentionally not
 * a deliverable Resend domain: the signup verification send fails silently and
 * never emails anyone real.
 */
export function uniqueEmail(): string {
  return `${uniqueToken()}@example.com`;
}

/** A unique display name for a throwaway customer. */
export function uniqueName(): string {
  return `E2E Tester ${uniqueToken()}`;
}

/** A small, structurally valid PDF for throwaway artwork uploads. */
export const THROWAWAY_PDF = Buffer.from(
  [
    "%PDF-1.4",
    "1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj",
    "2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj",
    "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj",
    "xref",
    "0 4",
    "trailer<</Size 4/Root 1 0 R>>",
    "%%EOF",
  ].join("\n"),
  "utf-8"
);

/** A valid Canadian shipping address used by the checkout helpers. */
export const CANADIAN_ADDRESS = {
  recipient: "E2E Recipient",
  line1: "123 Queen Street West",
  city: "Toronto",
  province: "Ontario",
  postalCode: "M5H 2N2",
  country: "Canada",
} as const;

/** The pre-created, verified staging customer fixture (when configured). */
export function customerFixture(): { email: string; password: string } | null {
  const email = optionalEnv("E2E_CUSTOMER_EMAIL");
  const password = optionalEnv("E2E_CUSTOMER_PASSWORD");
  if (!(email && password)) return null;
  return { email, password };
}

/** The staging operator fixture (when configured). */
export function adminFixture(): { email: string; password: string } | null {
  const email = optionalEnv("E2E_ADMIN_EMAIL");
  const password = optionalEnv("E2E_ADMIN_PASSWORD");
  if (!(email && password)) return null;
  return { email, password };
}

/** The customer signup password used across the throwaway-account specs. */
export const SIGNUP_PASSWORD = "gemprint-e2e-password-1";
