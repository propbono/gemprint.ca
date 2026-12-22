/**
 * Campaign attribution capture (UTM + gclid).
 *
 * Marketing links carry `utm_source`, `utm_medium`, `utm_campaign`,
 * `utm_content`, `utm_term` and/or `gclid`. On the first page load that has
 * any of them we persist a first-touch record in localStorage (90-day window)
 * and keep the current session's most recent tagged touch alongside it
 * (30-minute window). Later events read the stored values and attach them as
 * PostHog properties, which is what makes posts, campaigns and paid traffic
 * measurable end to end.
 *
 * Everything here is side-effect free except the small `captureAttribution` /
 * `readAttribution` storage helpers, which accept an injected storage so they
 * can be unit-tested without a browser. All storage access is wrapped so a
 * private-mode browser (or a disabled localStorage) degrades to `{}` instead
 * of throwing.
 */

export const ATTRIBUTION_KEYS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
  "gclid",
] as const;

export type AttributionKey = (typeof ATTRIBUTION_KEYS)[number];

export type Attribution = Partial<Record<AttributionKey, string>>;

/** Anything with `.get(name)` — URLSearchParams, Next's ReadonlyURLSearchParams. */
export type SearchParamsLike = { get(name: string): string | null };

/** The subset of the Storage API this module needs. */
export type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** First campaign touch: written once, never overwritten. */
export const FIRST_TOUCH_KEY = "gemprint:attribution:first";
/** Most recent campaign touch: updated whenever a tagged URL is opened. */
export const SESSION_KEY = "gemprint:attribution:session";

/** Campaign values longer than this are truncated (keeps event payloads sane). */
const MAX_VALUE_LENGTH = 200;

/** Session last-touch window before it falls back to first-touch. */
export const SESSION_TTL_MS = 30 * 60 * 1000;
/** First-touch attribution window. */
export const FIRST_TOUCH_TTL_MS = 90 * 24 * 60 * 60 * 1000;

type StoredAttribution = {
  v: Attribution;
  exp: number;
};

function sanitizeValue(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim().slice(0, MAX_VALUE_LENGTH);
  return trimmed.length > 0 ? trimmed : undefined;
}

function parseParams(params: SearchParamsLike): Attribution {
  const attribution: Attribution = {};
  for (const key of ATTRIBUTION_KEYS) {
    const value = sanitizeValue(params.get(key));
    if (value) attribution[key] = value;
  }
  return attribution;
}

/**
 * Pure: extract the known attribution params from a query string (with or
 * without the leading `?`) or a URLSearchParams-like object. Unknown and
 * empty values are omitted.
 */
export function parseAttribution(
  source: string | SearchParamsLike | null | undefined
): Attribution {
  if (!source) return {};
  if (typeof source === "string") {
    const query = source.trim().replace(/^\?/, "");
    if (!query) return {};
    return parseParams(new URLSearchParams(query));
  }
  return parseParams(source);
}

/** Pure: coerce an unknown value (e.g. parsed JSON) back into an Attribution. */
export function sanitizeAttribution(value: unknown): Attribution {
  if (!value || typeof value !== "object") return {};
  const record = value as Record<string, unknown>;
  const attribution: Attribution = {};
  for (const key of ATTRIBUTION_KEYS) {
    const sanitized = sanitizeValue(record[key]);
    if (sanitized) attribution[key] = sanitized;
  }
  return attribution;
}

function resolveLocalStorage(): StorageLike | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function isStoredAttribution(value: unknown): value is StoredAttribution {
  return (
    typeof value === "object" &&
    value !== null &&
    "v" in value &&
    "exp" in value &&
    typeof (value as StoredAttribution).exp === "number" &&
    typeof (value as StoredAttribution).v === "object" &&
    (value as StoredAttribution).v !== null
  );
}

function readRecord(storage: StorageLike | null, key: string): Attribution {
  if (!storage) return {};
  try {
    const raw = storage.getItem(key);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!isStoredAttribution(parsed)) {
      storage.removeItem(key);
      return {};
    }
    if (parsed.exp <= Date.now()) {
      storage.removeItem(key);
      return {};
    }
    return sanitizeAttribution(parsed.v);
  } catch {
    return {};
  }
}

function writeRecord(
  storage: StorageLike | null,
  key: string,
  value: Attribution,
  ttlMs: number
): void {
  if (!storage) return;
  try {
    const record: StoredAttribution = { v: value, exp: Date.now() + ttlMs };
    storage.setItem(key, JSON.stringify(record));
  } catch {
    // Storage may be full or disabled (private mode); attribution just won't persist.
  }
}

/**
 * Persist attribution from the current URL. Call on every page load.
 *
 * - A URL carrying any attribution param updates the session record and, if
 *   this is the first touch, writes the first-touch record too.
 * - A URL with no attribution params leaves the stored records untouched.
 *
 * Returns the attribution that should be attached to this page's events.
 */
export function captureAttribution(
  search: string | SearchParamsLike | null | undefined = typeof window ===
  "undefined"
    ? ""
    : window.location.search,
  storage: StorageLike | null = resolveLocalStorage()
): Attribution {
  const incoming = parseAttribution(search);
  const firstTouch = readRecord(storage, FIRST_TOUCH_KEY);
  const session = readRecord(storage, SESSION_KEY);

  if (Object.keys(incoming).length > 0) {
    writeRecord(storage, SESSION_KEY, incoming, SESSION_TTL_MS);
    if (Object.keys(firstTouch).length === 0) {
      writeRecord(storage, FIRST_TOUCH_KEY, incoming, FIRST_TOUCH_TTL_MS);
    }
    return incoming;
  }

  return Object.keys(session).length > 0 ? session : firstTouch;
}

/**
 * Attribution to attach to an event right now: the current session's touch,
 * else the stored first touch, else `{}`.
 */
export function readAttribution(
  storage: StorageLike | null = resolveLocalStorage()
): Attribution {
  const session = readRecord(storage, SESSION_KEY);
  if (Object.keys(session).length > 0) return session;
  return readRecord(storage, FIRST_TOUCH_KEY);
}

/**
 * Pure: merge attribution onto an event's properties. The event's own
 * properties win if a key ever collides.
 */
export function withAttribution(
  properties: Record<string, unknown>,
  attribution: Attribution
): Record<string, unknown> {
  return { ...attribution, ...properties };
}

/** Clear the stored first-touch and session records. */
export function clearAttribution(
  storage: StorageLike | null = resolveLocalStorage()
): void {
  if (!storage) return;
  try {
    storage.removeItem(FIRST_TOUCH_KEY);
    storage.removeItem(SESSION_KEY);
  } catch {
    // Nothing to clear when storage is unavailable.
  }
}
