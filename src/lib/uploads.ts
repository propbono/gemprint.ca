/**
 * Artwork upload validation + storage keys.
 *
 * The storefront accepts print-ready PDFs only. Everything here is pure and
 * side-effect free so the init/finalize validation can be unit-tested without
 * a storage driver or a database.
 */

export const PDF_MIME_TYPE = "application/pdf";

/** The FAQ promises PDF artwork up to 64 MB per file. */
export const MAX_UPLOAD_BYTES = 64 * 1024 * 1024;

/** A PDF always begins with the `%PDF-` magic bytes. */
export const PDF_MAGIC_BYTES = [0x25, 0x50, 0x44, 0x46, 0x2d];

export type UploadInitInput = {
  fileName: string;
  contentType: string;
  size: number;
};

export type UploadInitValidation =
  | { ok: true; fileName: string; contentType: string; size: number }
  | { ok: false; error: string };

/**
 * Checks the declared MIME type and size. The file bytes are not available at
 * init time (the browser PUTs them straight to storage), so the magic-bytes
 * check happens at finalize once the object exists.
 */
export function validateUploadInit(input: unknown): UploadInitValidation {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { ok: false, error: "request body must be a JSON object" };
  }
  const record = input as Record<string, unknown>;
  const allowed = new Set(["fileName", "contentType", "size"]);
  const unknown = Object.keys(record).filter((key) => !allowed.has(key));
  if (unknown.length > 0) {
    return { ok: false, error: `unexpected field(s): ${unknown.join(", ")}` };
  }
  const { fileName, contentType, size } = record;
  if (typeof fileName !== "string" || fileName.trim().length === 0) {
    return { ok: false, error: "fileName must be a non-empty string" };
  }
  if (contentType !== PDF_MIME_TYPE) {
    return { ok: false, error: "only PDF artwork is accepted" };
  }
  if (
    typeof size !== "number" ||
    !Number.isInteger(size) ||
    size <= 0 ||
    size > MAX_UPLOAD_BYTES
  ) {
    return {
      ok: false,
      error: `size must be an integer between 1 and ${MAX_UPLOAD_BYTES} bytes`,
    };
  }
  return {
    ok: true,
    fileName: fileName.trim(),
    contentType,
    size,
  };
}

/** True when the first bytes of a file are the `%PDF-` magic bytes. */
export function isPdfMagicBytes(bytes: Uint8Array): boolean {
  if (bytes.length < PDF_MAGIC_BYTES.length) return false;
  return PDF_MAGIC_BYTES.every((byte, index) => bytes[index] === byte);
}

export type FinalizeInput = {
  key: string;
  fileName: string;
  size: number;
  token: string;
};

export type FinalizeValidation =
  | {
      ok: true;
      key: string;
      fileName: string;
      size: number;
      token: string;
    }
  | { ok: false; error: string };

/** Storage keys are `print-files/YYYY/MM/<id>.pdf` — never a client path. */
const STORAGE_KEY_PATTERN = /^print-files\/\d{4}\/\d{2}\/[a-zA-Z0-9-]+\.pdf$/;

export function isValidStorageKey(key: unknown): key is string {
  return typeof key === "string" && STORAGE_KEY_PATTERN.test(key);
}

export function validateFinalize(input: unknown): FinalizeValidation {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { ok: false, error: "request body must be a JSON object" };
  }
  const record = input as Record<string, unknown>;
  const allowed = new Set(["key", "fileName", "size", "token"]);
  const unknown = Object.keys(record).filter((key) => !allowed.has(key));
  if (unknown.length > 0) {
    return { ok: false, error: `unexpected field(s): ${unknown.join(", ")}` };
  }
  const { key, fileName, size, token } = record;
  if (!isValidStorageKey(key)) {
    return { ok: false, error: "invalid storage key" };
  }
  if (typeof fileName !== "string" || fileName.trim().length === 0) {
    return { ok: false, error: "fileName must be a non-empty string" };
  }
  if (
    typeof size !== "number" ||
    !Number.isInteger(size) ||
    size <= 0 ||
    size > MAX_UPLOAD_BYTES
  ) {
    return {
      ok: false,
      error: `size must be an integer between 1 and ${MAX_UPLOAD_BYTES} bytes`,
    };
  }
  if (typeof token !== "string" || token.length === 0 || token.length > 512) {
    return { ok: false, error: "token must be a non-empty string" };
  }
  return { ok: true, key, fileName: fileName.trim(), size, token };
}

/** Generates a private, unguessable storage key under `print-files/`. */
export function generateStorageKey(now: Date = new Date()): string {
  const id = globalThis.crypto?.randomUUID
    ? globalThis.crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const year = now.getUTCFullYear();
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  return `print-files/${year}/${month}/${id}.pdf`;
}

/**
 * Sanitises an operator-uploaded artwork file name for the `displayName`
 * field: strips any directory segments (both `/` and `\`), control/unsafe
 * characters, collapses whitespace, caps the length and ensures a `.pdf`
 * suffix. Display-only — the private storage key is always generated
 * server-side and never derived from the uploaded name.
 */
export function sanitizeArtworkDisplayName(rawName: unknown): string {
  const input = typeof rawName === "string" ? rawName : "";
  const base = input.split(/[\\/]/).pop() ?? "";
  const withoutControls = Array.from(base, (char) =>
    char.charCodeAt(0) <= 0x1f || char.charCodeAt(0) === 0x7f ? "" : char
  ).join("");
  const cleaned = withoutControls
    .replace(/[<>:"|?*]/g, "_")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned === "" || cleaned === "." || cleaned === "..") {
    return "artwork.pdf";
  }
  const hasPdfSuffix = /\.pdf$/i.test(cleaned);
  const suffix = hasPdfSuffix ? cleaned.slice(-4) : ".pdf";
  const stem = hasPdfSuffix ? cleaned.slice(0, -4) : cleaned;
  const maxBase = 200 - suffix.length;
  const limited = stem.length > maxBase ? stem.slice(0, maxBase) : stem;
  return `${limited}${suffix}`;
}

/**
 * Short, product-specific artwork guidance shown next to the per-line upload.
 * Wording reuses the FAQ's bleed guidance and the catalogue's NCR / yard-sign
 * specifics.
 */
export function artworkGuidance(categorySlug?: string | null): string {
  switch (categorySlug) {
    case "ncr-forms":
      return "NCR forms: supply artwork without bleed.";
    case "yard-signs":
      return "Yard signs / coroplast: set your artwork to the final orientation.";
    default:
      return "Print-ready PDF · 300 dpi · CMYK · fonts outlined · 3mm bleed on all edges.";
  }
}
