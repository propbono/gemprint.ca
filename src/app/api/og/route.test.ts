// @vitest-environment node
import type { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const captured = vi.hoisted(() => ({ args: [] as unknown[][] }));

vi.mock("next/og", () => ({
  ImageResponse: class {
    constructor(...args: unknown[]) {
      captured.args.push(args);
    }
  },
}));

import { resetOgFontsCache } from "@/lib/og/fonts";
import { OG_DEFAULT_IMAGE_PATH } from "@/lib/og/og-params";
import { GET } from "./route";

const ORIGIN = "https://gemprint.ca";
const fetchMock = vi.fn();

function fakeRequest(query: string): NextRequest {
  return {
    nextUrl: new URL(`${ORIGIN}/api/og?${query}`),
  } as unknown as NextRequest;
}

type ElementLike = {
  props?: { alt?: string; src?: string; children?: unknown };
};

function findBackgroundSrc(node: unknown): string | null {
  if (!node || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findBackgroundSrc(child);
      if (found) return found;
    }
    return null;
  }
  const element = node as ElementLike;
  if (
    element.props?.alt === "background" &&
    typeof element.props.src === "string"
  ) {
    return element.props.src;
  }
  return findBackgroundSrc(element.props?.children);
}

beforeEach(() => {
  captured.args.length = 0;
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({
    ok: true,
    arrayBuffer: async () => new ArrayBuffer(8),
  });
  vi.stubGlobal("fetch", fetchMock);
  resetOgFontsCache();
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetOgFontsCache();
});

describe("GET /api/og", () => {
  it("rejects an external img URL and renders the local default background", async () => {
    await GET(
      fakeRequest("title=Hello&img=https%3A%2F%2Fevil.example%2Ftracker.jpg")
    );

    expect(captured.args).toHaveLength(1);
    expect(findBackgroundSrc(captured.args[0][0])).toBe(
      `${ORIGIN}${OG_DEFAULT_IMAGE_PATH}`
    );

    // Only the vendored same-origin fonts are fetched; nothing external.
    const urls = fetchMock.mock.calls.map(([url]) => url as string);
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) {
      expect(new URL(url).origin).toBe(ORIGIN);
      expect(url).toMatch(/\/fonts\/Ubuntu-(Regular|Bold)\.ttf$/);
    }
  });

  it("renders a valid same-origin local image path", async () => {
    await GET(
      fakeRequest(
        "img=%2Fimages%2Fbusiness-cards%2Fbusiness_cards_color_01.jpg"
      )
    );

    expect(findBackgroundSrc(captured.args[0][0])).toBe(
      `${ORIGIN}/images/business-cards/business_cards_color_01.jpg`
    );
  });
});
