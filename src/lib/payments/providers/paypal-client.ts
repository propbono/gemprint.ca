/**
 * Shared PayPal REST helpers (native `fetch`, no SDK).
 *
 * Holds the env-derived configuration and the OAuth2 token exchange used by
 * both the checkout provider (`paypal.ts`) and the return-page reconciliation
 * (`paypal-reconcile.ts`), so the base URL / credential parsing lives in one
 * place. Secrets are only ever placed in the `Authorization` header and are
 * never logged or returned to callers.
 *
 * Base URL: sandbox `https://api-m.sandbox.paypal.com` by default; set
 * `PAYPAL_ENVIRONMENT=live` to target `https://api-m.paypal.com`.
 */

export const PAYPAL_PROVIDER_ID = "paypal";

/** The single currency this store quotes and charges in. */
export const PAYPAL_ORDER_CURRENCY = "cad";

/** Bound every PayPal REST call so checkout/confirmation can never hang. */
export const PAYPAL_API_TIMEOUT_MS = 9000;

export type PaypalEnvironment = "sandbox" | "live";

export type PaypalCredentials = {
  clientId: string;
  clientSecret: string;
};

export function paypalEnvironment(
  env: Record<string, string | undefined> = process.env
): PaypalEnvironment {
  const raw = (env.PAYPAL_ENVIRONMENT ?? "").trim().toLowerCase();
  return raw === "live" ? "live" : "sandbox";
}

export function paypalApiBase(
  env: Record<string, string | undefined> = process.env
): string {
  return paypalEnvironment(env) === "live"
    ? "https://api-m.paypal.com"
    : "https://api-m.sandbox.paypal.com";
}

/** Both REST app credentials, or `null` when either is missing/blank. */
export function paypalCredentials(
  env: Record<string, string | undefined> = process.env
): PaypalCredentials | null {
  const clientId = (env.PAYPAL_CLIENT_ID ?? "").trim();
  const clientSecret = (env.PAYPAL_CLIENT_SECRET ?? "").trim();
  if (clientId === "" || clientSecret === "") return null;
  return { clientId, clientSecret };
}

/**
 * `fetch` with a bounded timeout. Throws on network error/abort; callers catch
 * and fail closed. Native fetch keeps this dependency-free.
 */
export async function paypalFetch(
  input: string,
  init: RequestInit,
  timeoutMs: number = PAYPAL_API_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Exchange the REST app credentials for an OAuth2 access token
 * (`POST /v1/oauth2/token`, `grant_type=client_credentials`, HTTP Basic).
 * Returns `null` on any failure — never the credentials.
 */
export async function fetchPaypalAccessToken(
  credentials: PaypalCredentials,
  options: { baseUrl?: string; timeoutMs?: number } = {}
): Promise<string | null> {
  const baseUrl = options.baseUrl ?? paypalApiBase();
  const timeoutMs = options.timeoutMs ?? PAYPAL_API_TIMEOUT_MS;
  const basic = Buffer.from(
    `${credentials.clientId}:${credentials.clientSecret}`
  ).toString("base64");
  try {
    const response = await paypalFetch(
      `${baseUrl}/v1/oauth2/token`,
      {
        method: "POST",
        headers: {
          Authorization: `Basic ${basic}`,
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: "grant_type=client_credentials",
      },
      timeoutMs
    );
    if (!response.ok) return null;
    const data = (await response.json()) as { access_token?: unknown };
    if (typeof data.access_token !== "string") return null;
    const token = data.access_token.trim();
    return token === "" ? null : token;
  } catch {
    return null;
  }
}

/** Parse a PayPal decimal money string (e.g. "150.86") to a number, or null. */
export function parsePaypalAmountValue(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed === "") return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

/** A PayPal money shape (`amount`), shared by the provider and reconciler. */
export type PaypalAmountShape = {
  currency_code?: unknown;
  value?: unknown;
};
