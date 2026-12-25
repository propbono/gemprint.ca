/**
 * Minimal dependency-free server logger.
 *
 * One structured JSON line per event through `console`, with a strict
 * redaction policy so database/quote failures become visible in server logs
 * without ever leaking secrets or customer PII:
 *
 * - Message text is sanitized (URLs, emails, bearer tokens, API keys, JWTs,
 *   long opaque tokens and card-like digit runs are replaced).
 * - Operation context is ALLOWLISTED (`operation`, `collection`, `id`,
 *   `slug`, ...). Anything else — passwords, tokens, env values, addresses,
 *   full raw objects — is dropped before it reaches the sink.
 * - Errors are reduced to `{ name, message }` (both sanitized); raw error
 *   objects, stacks and arbitrary properties are never serialized.
 *
 * Logging never throws: a failing or throwing `console` must not be able to
 * break a request. Level threshold is read from `LOG_LEVEL`
 * (`debug` | `info` | `warn` | `error` | `silent`, default `info`).
 *
 * The `noConsole` lint rule is exempted for this file only (see `biome.json`).
 */

export type LogLevel = "debug" | "info" | "warn" | "error";

export type LogContext = Record<string, unknown>;

export type SafeErrorSummary = {
  name: string;
  message: string;
};

const LEVEL_RANK: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

/** Threshold that suppresses every level. */
const SILENT_RANK = 100;

/**
 * Only these keys may appear in the structured context. Anything else
 * (secrets, env values, emails, addresses, tokens, raw records) is dropped.
 */
const SAFE_CONTEXT_KEYS = new Set([
  "operation",
  "collection",
  "id",
  "slug",
  "categorySlug",
  "productId",
  "orderId",
  "type",
  "status",
  "count",
  "limit",
  "attempt",
]);

const MAX_MESSAGE_LENGTH = 500;
const MAX_CONTEXT_VALUE_LENGTH = 120;
const MAX_ERROR_NAME_LENGTH = 60;

/** Order matters: URLs and emails are removed before generic token rules. */
const REDACTION_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>)]+/gi, "[url]"],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]"],
  [/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]"],
  [/\b(?:re|rs|sk|pk|rk|whsec)[_-][A-Za-z0-9_-]{6,}\b/g, "[redacted]"],
  [/\beyJ[A-Za-z0-9._-]{10,}\b/g, "[redacted]"],
  [/\b(?:\d[ -]*){13,19}\b/g, "[redacted]"],
  [/\b[A-Za-z0-9_-]{32,}\b/g, "[redacted]"],
];

/**
 * Strip anything sensitive from free text and collapse it to one line,
 * truncated to `maxLength`. Never throws.
 */
export function sanitizeLogText(
  value: string,
  maxLength = MAX_CONTEXT_VALUE_LENGTH
): string {
  let out = typeof value === "string" ? value : String(value ?? "");
  for (const [pattern, replacement] of REDACTION_RULES) {
    out = out.replace(pattern, replacement);
  }
  const cleaned = out.replace(/\s+/g, " ").trim();
  return cleaned.length > maxLength
    ? `${cleaned.slice(0, maxLength)}…`
    : cleaned;
}

/**
 * Reduce any thrown value to a safe `{ name, message }` pair. Only the error
 * name and message are read — never stacks, props or nested objects (which
 * can carry tokens, SQL parameters or customer data).
 */
function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

function readErrorFields(error: object): { name: string; message: string } {
  const record = error as {
    name?: unknown;
    message?: unknown;
    code?: unknown;
  };
  const code = nonEmptyString(record.code);
  return {
    name: nonEmptyString(record.name) ?? "Error",
    message:
      nonEmptyString(record.message) ??
      (code ? `code ${code}` : "(no message)"),
  };
}

export function summarizeError(error: unknown): SafeErrorSummary {
  const fields =
    error instanceof Error || (typeof error === "object" && error !== null)
      ? readErrorFields(error)
      : null;
  const name = fields?.name ?? "Error";
  const message =
    fields?.message ??
    (typeof error === "string" ? error : "(non-error value)");
  return {
    name: sanitizeLogText(name, MAX_ERROR_NAME_LENGTH),
    message: sanitizeLogText(message, MAX_MESSAGE_LENGTH),
  };
}

/** Keep only allowlisted context keys with primitive, sanitized values. */
function sanitizeContext(
  context: unknown
): Record<string, string | number | boolean> {
  const safe: Record<string, string | number | boolean> = {};
  if (!context || typeof context !== "object") return safe;
  for (const [key, value] of Object.entries(
    context as Record<string, unknown>
  )) {
    if (!SAFE_CONTEXT_KEYS.has(key)) continue;
    if (typeof value === "number" && Number.isFinite(value)) {
      safe[key] = value;
    } else if (typeof value === "boolean") {
      safe[key] = value;
    } else if (typeof value === "string") {
      safe[key] = sanitizeLogText(value, MAX_CONTEXT_VALUE_LENGTH);
    }
  }
  return safe;
}

/** Current minimum level from `LOG_LEVEL` (default `info`). */
export function resolveLogThreshold(): number {
  const raw = (process.env.LOG_LEVEL ?? "").trim().toLowerCase();
  if (!raw) return LEVEL_RANK.info;
  if (raw === "silent" || raw === "off" || raw === "none") return SILENT_RANK;
  return LEVEL_RANK[raw as LogLevel] ?? LEVEL_RANK.info;
}

function writeLine(level: LogLevel, line: string): void {
  const sink =
    level === "debug"
      ? console.debug
      : level === "info"
        ? console.info
        : level === "warn"
          ? console.warn
          : console.error;
  sink.call(console, line);
}

function emit(
  level: LogLevel,
  message: string,
  context?: LogContext,
  error?: unknown
): void {
  try {
    if (LEVEL_RANK[level] < resolveLogThreshold()) return;
    const entry: Record<string, unknown> = {
      level,
      time: new Date().toISOString(),
      msg: sanitizeLogText(
        typeof message === "string" ? message : String(message ?? ""),
        MAX_MESSAGE_LENGTH
      ),
      ...sanitizeContext(context),
    };
    if (error !== undefined) entry.err = summarizeError(error);
    writeLine(level, JSON.stringify(entry));
  } catch {
    // Logging must never break the caller.
  }
}

export const logger = {
  debug(message: string, context?: LogContext, error?: unknown): void {
    emit("debug", message, context, error);
  },
  info(message: string, context?: LogContext, error?: unknown): void {
    emit("info", message, context, error);
  },
  warn(message: string, context?: LogContext, error?: unknown): void {
    emit("warn", message, context, error);
  },
  error(message: string, context?: LogContext, error?: unknown): void {
    emit("error", message, context, error);
  },
};
