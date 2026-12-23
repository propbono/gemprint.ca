import { describe, expect, it } from "vitest";
import {
  MAX_UPLOAD_BYTES,
  PDF_MAGIC_BYTES,
  artworkGuidance,
  generateStorageKey,
  isPdfMagicBytes,
  isValidStorageKey,
  sanitizeArtworkDisplayName,
  validateFinalize,
  validateUploadInit,
} from "./uploads";

describe("validateUploadInit", () => {
  it("accepts a PDF within the size limit", () => {
    const result = validateUploadInit({
      fileName: "artwork.pdf",
      contentType: "application/pdf",
      size: 1024,
    });
    expect(result.ok).toBe(true);
  });

  it("rejects a non-PDF content type", () => {
    const result = validateUploadInit({
      fileName: "artwork.png",
      contentType: "image/png",
      size: 1024,
    });
    expect(result.ok).toBe(false);
  });

  it("rejects a size above the 64 MB limit", () => {
    const result = validateUploadInit({
      fileName: "artwork.pdf",
      contentType: "application/pdf",
      size: MAX_UPLOAD_BYTES + 1,
    });
    expect(result.ok).toBe(false);
  });

  it("rejects a zero or negative size", () => {
    expect(
      validateUploadInit({
        fileName: "artwork.pdf",
        contentType: "application/pdf",
        size: 0,
      }).ok
    ).toBe(false);
    expect(
      validateUploadInit({
        fileName: "artwork.pdf",
        contentType: "application/pdf",
        size: -1,
      }).ok
    ).toBe(false);
  });

  it("rejects unknown fields", () => {
    const result = validateUploadInit({
      fileName: "artwork.pdf",
      contentType: "application/pdf",
      size: 1024,
      key: "sneaky",
    });
    expect(result.ok).toBe(false);
  });
});

describe("isPdfMagicBytes", () => {
  it("accepts the %PDF- magic bytes", () => {
    expect(isPdfMagicBytes(new Uint8Array(PDF_MAGIC_BYTES))).toBe(true);
  });

  it("accepts a longer buffer that starts with %PDF-", () => {
    const bytes = new Uint8Array([...PDF_MAGIC_BYTES, 0x0a, 0x31]);
    expect(isPdfMagicBytes(bytes)).toBe(true);
  });

  it("rejects bytes that are not a PDF", () => {
    expect(
      isPdfMagicBytes(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d]))
    ).toBe(false);
    expect(isPdfMagicBytes(new Uint8Array([0x25, 0x50]))).toBe(false);
  });
});

describe("isValidStorageKey", () => {
  it("accepts the generated key shape", () => {
    expect(isValidStorageKey("print-files/2026/12/abc-123.pdf")).toBe(true);
  });

  it("rejects path traversal and unexpected shapes", () => {
    expect(isValidStorageKey("../../etc/passwd")).toBe(false);
    expect(isValidStorageKey("print-files/../x.pdf")).toBe(false);
    expect(isValidStorageKey("print-files/2026/12/../../x.pdf")).toBe(false);
    expect(isValidStorageKey("other/2026/12/abc.pdf")).toBe(false);
    expect(isValidStorageKey(42)).toBe(false);
  });
});

describe("validateFinalize", () => {
  it("accepts a valid finalize body", () => {
    const result = validateFinalize({
      key: "print-files/2026/12/abc-123.pdf",
      fileName: "artwork.pdf",
      size: 1024,
      token: "signed-session-token",
    });
    expect(result.ok).toBe(true);
  });

  it("rejects an invalid key", () => {
    expect(
      validateFinalize({
        key: "../etc/passwd",
        fileName: "artwork.pdf",
        size: 1024,
      }).ok
    ).toBe(false);
  });

  it("rejects a size above the limit", () => {
    expect(
      validateFinalize({
        key: "print-files/2026/12/abc-123.pdf",
        fileName: "artwork.pdf",
        size: MAX_UPLOAD_BYTES + 1,
      }).ok
    ).toBe(false);
  });
});

describe("generateStorageKey", () => {
  it("produces a valid, unique key", () => {
    const first = generateStorageKey(new Date("2026-12-16T00:00:00Z"));
    const second = generateStorageKey(new Date("2026-12-16T00:00:00Z"));
    expect(isValidStorageKey(first)).toBe(true);
    expect(first).not.toBe(second);
    expect(first).toMatch(/^print-files\/2026\/12\//);
  });
});

describe("artworkGuidance", () => {
  it("uses NCR-specific wording", () => {
    expect(artworkGuidance("ncr-forms")).toMatch(/without bleed/i);
  });

  it("uses yard-sign/coroplast wording", () => {
    expect(artworkGuidance("yard-signs")).toMatch(/orientation/i);
  });

  it("falls back to the standard print guidance", () => {
    expect(artworkGuidance("business-cards")).toMatch(/300 dpi/i);
    expect(artworkGuidance(null)).toMatch(/3mm bleed/i);
  });
});

describe("sanitizeArtworkDisplayName", () => {
  it("strips directory segments and keeps a safe PDF name", () => {
    expect(sanitizeArtworkDisplayName("../../uploads\\My Artwork.pdf")).toBe(
      "My Artwork.pdf"
    );
    expect(sanitizeArtworkDisplayName("/tmp/order/logo.PDF")).toBe("logo.PDF");
  });

  it("adds a .pdf suffix when the original name has none", () => {
    expect(sanitizeArtworkDisplayName("business card")).toBe(
      "business card.pdf"
    );
  });

  it("replaces control/unsafe characters and falls back for empty names", () => {
    expect(sanitizeArtworkDisplayName("a\u0000b<>c d.pdf")).toBe("ab__c d.pdf");
    expect(sanitizeArtworkDisplayName("../..")).toBe("artwork.pdf");
    expect(sanitizeArtworkDisplayName("")).toBe("artwork.pdf");
    expect(sanitizeArtworkDisplayName(null)).toBe("artwork.pdf");
  });

  it("caps very long names", () => {
    const result = sanitizeArtworkDisplayName(`${"a".repeat(300)}.pdf`);
    expect(result.length).toBe(200);
    expect(result.endsWith(".pdf")).toBe(true);
  });
});
