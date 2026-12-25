// @vitest-environment node
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  OG_DEFAULT_DESCRIPTION,
  OG_DEFAULT_IMAGE_PATH,
  OG_DEFAULT_TITLE,
  resolveLocalOgImageUrl,
  resolveOgParams,
  sanitizeOgOptionalText,
  sanitizeOgText,
} from "./og-params";

const ORIGIN = "https://gemprint.ca";

function params(query: Record<string, string>): URLSearchParams {
  return new URLSearchParams(query);
}

describe("OG text param sanitization", () => {
  it("sanitizes whitespace/control characters and bounds length", () => {
    expect(sanitizeOgText("  Hello\n\tworld  ", "fallback", 40)).toBe(
      "Hello world"
    );
    expect(sanitizeOgText(null, "fallback", 40)).toBe("fallback");
    expect(sanitizeOgText("   ", "fallback", 40)).toBe("fallback");
    expect(sanitizeOgText("x".repeat(41), "fallback", 40)).toBe("fallback");
  });

  it("treats optional CTAs as null when blank or oversized", () => {
    expect(sanitizeOgOptionalText("Shop now", 40)).toBe("Shop now");
    expect(sanitizeOgOptionalText("", 40)).toBeNull();
    expect(sanitizeOgOptionalText("   ", 40)).toBeNull();
    expect(sanitizeOgOptionalText(null, 40)).toBeNull();
    expect(sanitizeOgOptionalText("x".repeat(41), 40)).toBeNull();
  });
});

describe("resolveLocalOgImageUrl", () => {
  it("accepts same-origin local image paths ending in .png/.jpg/.jpeg", () => {
    for (const path of [
      "/images/products/flyers.jpg",
      "/images/business-cards/business_cards_laminated_02.jpg",
      "/images/hero.png",
      "/images/about.jpeg",
      "/images/case.JPG",
    ]) {
      expect(resolveLocalOgImageUrl(path, ORIGIN)).toBe(`${ORIGIN}${path}`);
    }
  });

  it("rejects external, protocol-relative, and scheme-bearing URLs", () => {
    for (const candidate of [
      "https://evil.example/tracker.jpg",
      "http://evil.example/tracker.jpg",
      // Absolute URLs are rejected even when they point at our own origin.
      `${ORIGIN}/images/hero.jpg`,
      "//evil.example/tracker.jpg",
      "///evil.example/tracker.jpg",
      "images/hero.jpg",
      "javascript:alert(1)//.jpg",
      "data:image/jpeg;base64,AAAA.jpg",
      "file:///etc/passwd.jpg",
    ]) {
      expect(resolveLocalOgImageUrl(candidate, ORIGIN)).toBeNull();
    }
  });

  it("rejects backslashes, encoded tricks, traversal, and non-image paths", () => {
    for (const candidate of [
      "/images\\hero.jpg",
      "/images/%5Chero.jpg",
      "/images/../secrets.jpg",
      "/images/%2e%2e/secrets.jpg",
      "/%2e%2e%2fsecrets.jpg",
      "/images/./hero.jpg",
      "/images//hero.jpg",
      "/api/og?img=/images/hero.jpg",
      "/images/hero.jpg?x=1",
      "/images/hero.jpg#frag",
      "/images/hero.svg",
      "/images/hero.webp",
      "/fonts/Ubuntu-Regular.ttf",
      "/admin/logo.jpg",
      "/images/hero.jpg%00.png",
      `/${"a".repeat(300)}.jpg`,
    ]) {
      expect(resolveLocalOgImageUrl(candidate, ORIGIN)).toBeNull();
    }
  });
});

describe("resolveOgParams", () => {
  it("falls back to the defaults for missing or oversized params", () => {
    const defaults = resolveOgParams(params({}), ORIGIN);
    expect(defaults).toEqual({
      title: OG_DEFAULT_TITLE,
      description: OG_DEFAULT_DESCRIPTION,
      cta1: null,
      cta2: null,
      imageUrl: `${ORIGIN}${OG_DEFAULT_IMAGE_PATH}`,
    });

    const oversized = resolveOgParams(
      params({
        title: "t".repeat(500),
        description: "d".repeat(500),
        cta1: "c".repeat(200),
        cta2: "c".repeat(200),
      }),
      ORIGIN
    );
    expect(oversized).toEqual(defaults);
  });

  it("keeps a valid local image and sanitized text params", () => {
    const resolved = resolveOgParams(
      params({
        title: "  Custom   title ",
        description: "  Custom description ",
        cta1: "Shop now",
        cta2: "Learn more",
        img: "/images/hero.png",
      }),
      ORIGIN
    );
    expect(resolved.title).toBe("Custom title");
    expect(resolved.description).toBe("Custom description");
    expect(resolved.cta1).toBe("Shop now");
    expect(resolved.cta2).toBe("Learn more");
    expect(resolved.imageUrl).toBe(`${ORIGIN}/images/hero.png`);
  });

  it("falls back to the local background for an external image param", () => {
    const resolved = resolveOgParams(
      params({ img: "https://evil.example/x.jpg" }),
      ORIGIN
    );
    expect(resolved.imageUrl).toBe(`${ORIGIN}${OG_DEFAULT_IMAGE_PATH}`);
  });
});

describe("vendored OG fonts", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.resetModules();
    fetchMock.mockReset();
    fetchMock.mockResolvedValue({
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(16),
    });
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("loads fonts from same-origin vendored paths and caches them per origin", async () => {
    const { loadOgFonts, resetOgFontsCache } = await import("./fonts");
    resetOgFontsCache();

    const fonts = await loadOgFonts(ORIGIN, fetchMock);
    expect(fonts.regular.byteLength).toBe(16);
    expect(fonts.bold.byteLength).toBe(16);

    const urls = fetchMock.mock.calls.map(([url]) => url as string);
    expect(urls).toEqual([
      `${ORIGIN}/fonts/Ubuntu-Regular.ttf`,
      `${ORIGIN}/fonts/Ubuntu-Bold.ttf`,
    ]);
    for (const url of urls) {
      expect(new URL(url).origin).toBe(ORIGIN);
    }

    // Cached: a second load does not refetch.
    await loadOgFonts(ORIGIN, fetchMock);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not fetch anything at module load", async () => {
    await import("./fonts");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("route source has no external github.com font fetch", () => {
    const source = readFileSync(
      new URL("../../app/api/og/route.tsx", import.meta.url),
      "utf8"
    );
    expect(source).not.toMatch(/github\.com/i);
    expect(source).not.toMatch(/Ubuntu-Regular|Ubuntu-Bold/);
  });
});
