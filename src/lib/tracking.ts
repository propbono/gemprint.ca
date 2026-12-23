/**
 * Pure tracking-field helpers shared by the Orders collection (field
 * validation) and the customer order detail page (safe link rendering).
 *
 * No React, no Payload — so URL-scheme checking stays unit-testable and the
 * same guard used at write time (rejecting a non-http(s) URL) is reused at
 * render time (never emitting a `javascript:`/`data:` link).
 */

/** True when the trimmed value is an absolute `http://` or `https://` URL. */
export function isHttpUrl(value: string | null | undefined): boolean {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (trimmed.length === 0) return false;
  try {
    const url = new URL(trimmed);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * The tracking URL to render as a link, or `null` when it is absent or not a
 * safe http(s) URL. Returns the trimmed value so whitespace around an
 * otherwise-valid URL doesn't leak into the `href`.
 */
export function safeTrackingUrl(
  value: string | null | undefined
): string | null {
  if (!isHttpUrl(value)) return null;
  return (value as string).trim();
}

/**
 * Field-level validator for `orders.trackingUrl`: empty is allowed (optional),
 * any non-empty value must be an absolute http(s) URL.
 */
export function validateTrackingUrl(value: unknown): true | string {
  if (value === null || value === undefined) return true;
  if (typeof value !== "string") {
    return "Tracking URL must be an http(s) URL.";
  }
  if (value.trim().length === 0) return true;
  if (isHttpUrl(value)) return true;
  return "Tracking URL must start with http:// or https://.";
}
