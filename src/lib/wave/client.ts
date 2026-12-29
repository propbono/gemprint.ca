/**
 * Wave GraphQL client — the HTTP transport + env-driven configuration.
 *
 * Wave's public API is one GraphQL endpoint. This module owns the plain
 * `fetch` POST, the bearer-token header, a request timeout, and normalised
 * errors. It reads configuration from environment variables only — the token
 * never touches the database and is never logged (it appears only in the
 * `Authorization` header).
 *
 * Safety rule: when invoicing is off or unconfigured, every Wave operation is
 * a no-op that returns `{ skipped: true }` — nothing breaks. See
 * `runWaveOperation` and the `queries.ts` wrappers.
 */

import { isPreviewSandboxDeployment } from "@/lib/site-url";

export const WAVE_API_URL_DEFAULT = "https://gql.waveapps.com/graphql/public";
export const WAVE_TIMEOUT_MS_DEFAULT = 10_000;

export type WaveEnv = Record<string, string | undefined>;

/** The GraphQL endpoint, overridable via `WAVE_API_URL`. */
export function waveApiUrl(env: WaveEnv = process.env): string {
  const url = (env.WAVE_API_URL ?? "").trim();
  return url === "" ? WAVE_API_URL_DEFAULT : url;
}

/** The bearer token. Empty when unset. */
export function waveAccessToken(env: WaveEnv = process.env): string {
  return (env.WAVE_ACCESS_TOKEN ?? "").trim();
}

/**
 * The Wave business id. The canonical source is the `wave-settings` global,
 * but `WAVE_BUSINESS_ID` acts as a fallback (useful before the global is
 * saved and for `waveConfigured()` checks that run before the DB is read).
 */
export function waveBusinessId(env: WaveEnv = process.env): string {
  return (env.WAVE_BUSINESS_ID ?? "").trim();
}

/**
 * The `WAVE_INVOICING_ENABLED` feature switch. OFF by default — every Wave
 * operation is a no-op until an operator sets it to `true`/`1`. Non-develop
 * preview deployments are always off regardless of the inherited shared
 * Preview value, so PR previews can never create/invoice in Wave.
 */
export function isWaveEnabled(env: WaveEnv = process.env): boolean {
  if (isPreviewSandboxDeployment(env)) return false;
  const flag = (env.WAVE_INVOICING_ENABLED ?? "").trim();
  return flag === "true" || flag === "1";
}

/**
 * Configured = a bearer token AND a business id are present (from the
 * settings global passed in, else the `WAVE_BUSINESS_ID` env fallback).
 */
export function waveConfigured(
  env: WaveEnv = process.env,
  businessId?: string | null
): boolean {
  const bid = (businessId ?? waveBusinessId(env)).trim();
  return waveAccessToken(env).length > 0 && bid.length > 0;
}

/** Invoicing is active only when the feature switch is on AND it is configured. */
export function waveActive(
  env: WaveEnv = process.env,
  businessId?: string | null
): boolean {
  return isWaveEnabled(env) && waveConfigured(env, businessId);
}

export type WaveErrorCode =
  | "graphql"
  | "http"
  | "network"
  | "timeout"
  | "pagination";

/** Normalised error. `message` carries Wave's own error text for GraphQL errors. */
export class WaveError extends Error {
  readonly code: WaveErrorCode;

  constructor(code: WaveErrorCode, message: string) {
    super(message);
    this.name = "WaveError";
    this.code = code;
  }
}

export function isWaveError(error: unknown): error is WaveError {
  return error instanceof WaveError;
}

/** Reduce any thrown value to a `WaveError` without leaking the token. */
export function toWaveError(error: unknown): WaveError {
  if (isWaveError(error)) return error;
  const message =
    error instanceof Error ? error.message : "Wave API request failed";
  return new WaveError("network", message);
}

/** A structural subset of `Response` so tests can return plain objects. */
export type WaveResponseLike = {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
};

export type WaveRequestOptions = {
  env?: WaveEnv;
  apiUrl?: string;
  token?: string;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
};

function isAbortError(error: unknown): boolean {
  return (
    error !== null &&
    typeof error === "object" &&
    (error as { name?: unknown }).name === "AbortError"
  );
}

type WaveGraphQLBody = {
  data?: unknown;
  errors?: { message?: string }[];
};

/**
 * One raw GraphQL request. Throws a normalised `WaveError` on GraphQL errors
 * (with Wave's messages), HTTP errors, network failures, or timeout. Never
 * logs the token.
 */
export async function waveGraphQLRequest<TData>(
  document: string,
  variables?: Record<string, unknown>,
  options: WaveRequestOptions = {}
): Promise<TData> {
  const env = options.env ?? process.env;
  const apiUrl = options.apiUrl ?? waveApiUrl(env);
  const token = options.token ?? waveAccessToken(env);
  const timeoutMs = options.timeoutMs ?? WAVE_TIMEOUT_MS_DEFAULT;

  if (token.length === 0) {
    throw new WaveError("graphql", "WAVE_ACCESS_TOKEN is not set");
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response: WaveResponseLike;
  try {
    response = await (options.fetchFn ?? fetch)(apiUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ query: document, variables: variables ?? {} }),
      signal: controller.signal,
    });
  } catch (error) {
    clearTimeout(timer);
    if (isAbortError(error)) {
      throw new WaveError(
        "timeout",
        `Wave API request timed out after ${timeoutMs}ms`
      );
    }
    throw toWaveError(error);
  }
  clearTimeout(timer);

  if (!response.ok) {
    throw new WaveError("http", `Wave API returned HTTP ${response.status}`);
  }

  let body: WaveGraphQLBody;
  try {
    body = (await response.json()) as WaveGraphQLBody;
  } catch {
    throw new WaveError("http", "Wave API returned a non-JSON response");
  }

  if (Array.isArray(body.errors) && body.errors.length > 0) {
    const messages = body.errors
      .map((error) => error.message ?? "Unknown Wave API error")
      .join("; ");
    throw new WaveError("graphql", messages);
  }

  if (body.data == null) {
    throw new WaveError("graphql", "Wave API returned no data");
  }

  return body.data as TData;
}

/**
 * The result of a Wave operation. `skipped: true` means invoicing is off or
 * unconfigured — a deliberate no-op, never an error. `ok: false` is a real
 * failure with a normalised `WaveError`.
 */
export type WaveOperationResult<TData> =
  | { skipped: true }
  | { skipped: false; ok: true; data: TData }
  | { skipped: false; ok: false; error: WaveError };

export type WaveOperationOptions = WaveRequestOptions & {
  /**
   * Business id for the `waveActive()` gate. When the operation already
   * carries the business id (e.g. in its input), the caller passes it here so
   * the skip check reads the same value. Falls back to `WAVE_BUSINESS_ID`.
   */
  businessId?: string | null;
};

/**
 * Run a Wave operation through the feature gate. When invoicing is off or
 * unconfigured it returns `{ skipped: true }` without making a request;
 * otherwise it performs the request and normalises any failure.
 */
export async function runWaveOperation<TData>(
  document: string,
  variables: Record<string, unknown>,
  options: WaveOperationOptions = {}
): Promise<WaveOperationResult<TData>> {
  if (!waveActive(options.env ?? process.env, options.businessId)) {
    return { skipped: true };
  }

  try {
    const data = await waveGraphQLRequest<TData>(document, variables, options);
    return { skipped: false, ok: true, data };
  } catch (error) {
    return { skipped: false, ok: false, error: toWaveError(error) };
  }
}
