/**
 * Query-parameter hardening for `GET /api/og`.
 *
 * The social-image endpoint is public and renders caller-supplied text and an
 * optional background image through `ImageResponse`. Every parameter is
 * bounded and sanitized here so the route never renders unbounded text and
 * never hands `ImageResponse` a remote URL:
 *
 * - `title` / `description`: trimmed, control characters stripped, collapsed
 *   whitespace; missing, blank, or oversized values fall back to the default.
 * - `cta1` / `cta2`: same sanitization; missing, blank, or oversized values
 *   become `null` (no CTA pill).
 * - `img`: only same-origin local image paths (under `/images/`, ending in
 *   `.png`/`.jpg`/`.jpeg`). Absolute URLs (`http://`, `https://`), protocol-
 *   relative URLs (`//host/...`), backslashes, encoded tricks, and traversal
 *   segments are rejected, and the resolved URL's origin is re-verified
 *   against the request origin. Anything invalid falls back to the local
 *   default background.
 */

export const OG_DEFAULT_TITLE = "Premium Print Solutions for Your Business";
export const OG_DEFAULT_DESCRIPTION =
  "From business cards to banners, we deliver high-quality print products with fast turnaround times and exceptional customer service.";
export const OG_DEFAULT_IMAGE_PATH =
  "/images/business-cards/business_cards_laminated_02.jpg";

export const OG_LIMITS = {
  title: 120,
  description: 300,
  cta: 40,
  img: 300,
} as const;

/** Local asset directory the OG image may read from, and allowed extensions. */
const LOCAL_IMAGE_PREFIX = "/images/";
const ALLOWED_IMAGE_EXTENSIONS = [".png", ".jpg", ".jpeg"] as const;
const SAFE_PATH_PATTERN = /^\/[A-Za-z0-9._~\-/]+$/;
const SCHEME_PATTERN = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

export type OgParams = {
  title: string;
  description: string;
  cta1: string | null;
  cta2: string | null;
  /** Same-origin absolute URL for the rendered background image. */
  imageUrl: string;
};

function isControlCode(code: number): boolean {
  return code <= 0x1f || code === 0x7f;
}

function hasControlChar(value: string): boolean {
  for (const char of value) {
    if (isControlCode(char.codePointAt(0) ?? 0)) return true;
  }
  return false;
}

function stripControlChars(value: string): string {
  let result = "";
  for (const char of value) {
    result += isControlCode(char.codePointAt(0) ?? 0) ? " " : char;
  }
  return result;
}

function sanitizeText(raw: string | null): string {
  if (typeof raw !== "string") return "";
  return stripControlChars(raw).replace(/\s+/g, " ").trim();
}

/**
 * A bounded text param: over-long raw input is rejected wholesale (falling
 * back) rather than silently truncated, so an oversized param can never reach
 * the renderer in any form.
 */
export function sanitizeOgText(
  raw: string | null,
  fallback: string,
  maxLength: number
): string {
  const cleaned = sanitizeText(raw);
  if (cleaned === "" || cleaned.length > maxLength) return fallback;
  return cleaned;
}

/** An optional bounded text param: invalid/blank/oversized becomes `null`. */
export function sanitizeOgOptionalText(
  raw: string | null,
  maxLength: number
): string | null {
  const cleaned = sanitizeText(raw);
  if (cleaned === "" || cleaned.length > maxLength) return null;
  return cleaned;
}

function decodeFully(value: string): string | null {
  // Decode up to a small fixed depth so double/triple-encoded traversal or
  // scheme tricks are still caught, without looping forever on `%25`.
  let current = value;
  for (let i = 0; i < 4; i += 1) {
    let next: string;
    try {
      next = decodeURIComponent(current);
    } catch {
      // Malformed percent-encoding is not a valid local path.
      return null;
    }
    if (next === current) return current;
    current = next;
  }
  return current;
}

/**
 * Validates a candidate `img` param and returns the same-origin absolute URL to
 * fetch, or `null` when it is not a safe local image path.
 */
function hasUnsafeSegments(candidate: string): boolean {
  const path = candidate.split(/[?#]/, 1)[0];
  return path.split("/").some((segment) => segment === "." || segment === "..");
}

/**
 * Returns the fully decoded path when the raw value is syntactically a safe
 * local path (no scheme, no protocol-relative form, no backslashes, no
 * control characters, no duplicate slashes, no dot segments), or `null`.
 */
function decodeSafeLocalPath(raw: string): string | null {
  if (raw === "" || raw !== raw.trim() || hasControlChar(raw)) return null;

  const decoded = decodeFully(raw);
  if (decoded === null || decoded === "" || decoded !== decoded.trim()) {
    return null;
  }
  if (hasControlChar(decoded)) return null;
  if (decoded.includes("\\") || decoded.includes("//")) return null;
  if (SCHEME_PATTERN.test(decoded) || !decoded.startsWith("/")) return null;
  if (hasUnsafeSegments(raw) || hasUnsafeSegments(decoded)) return null;

  return decoded;
}

function isAllowedImagePathname(pathname: string): boolean {
  if (!SAFE_PATH_PATTERN.test(pathname)) return false;
  if (!pathname.startsWith(LOCAL_IMAGE_PREFIX)) return false;
  const lower = pathname.toLowerCase();
  return ALLOWED_IMAGE_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

/**
 * Validates a candidate `img` param and returns the same-origin absolute URL to
 * fetch, or `null` when it is not a safe local image path.
 */
export function resolveLocalOgImageUrl(
  raw: string | null,
  origin: string
): string | null {
  if (typeof raw !== "string") return null;
  if (raw.length === 0 || raw.length > OG_LIMITS.img) return null;

  const decoded = decodeSafeLocalPath(raw);
  if (decoded === null) return null;

  let requestOrigin: URL;
  let resolved: URL;
  try {
    requestOrigin = new URL(origin);
    resolved = new URL(decoded, requestOrigin.origin);
  } catch {
    return null;
  }

  // Re-verify: the resolved URL must stay on the request origin, carry no
  // credentials, query or fragment, and point at a safe local image path.
  if (resolved.origin !== requestOrigin.origin) return null;
  if (resolved.username !== "" || resolved.password !== "") return null;
  if (resolved.search !== "" || resolved.hash !== "") return null;
  if (!isAllowedImagePathname(resolved.pathname)) return null;

  return resolved.toString();
}

/**
 * Resolves and sanitizes every OG image query param. `img` only ever resolves
 * to a same-origin local asset; everything invalid falls back to the local
 * default background image.
 */
export function resolveOgParams(
  searchParams: Pick<URLSearchParams, "get">,
  origin: string
): OgParams {
  const fallbackImage = new URL(OG_DEFAULT_IMAGE_PATH, origin).toString();
  return {
    title: sanitizeOgText(
      searchParams.get("title"),
      OG_DEFAULT_TITLE,
      OG_LIMITS.title
    ),
    description: sanitizeOgText(
      searchParams.get("description"),
      OG_DEFAULT_DESCRIPTION,
      OG_LIMITS.description
    ),
    cta1: sanitizeOgOptionalText(searchParams.get("cta1"), OG_LIMITS.cta),
    cta2: sanitizeOgOptionalText(searchParams.get("cta2"), OG_LIMITS.cta),
    imageUrl:
      resolveLocalOgImageUrl(searchParams.get("img"), origin) ?? fallbackImage,
  };
}
