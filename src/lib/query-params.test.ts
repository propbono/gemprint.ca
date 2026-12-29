import { describe, expect, it } from "vitest";
import { firstQueryValue } from "./query-params";

describe("firstQueryValue (duplicate-param safety)", () => {
  it("returns a plain string value unchanged", () => {
    expect(firstQueryValue("flyers")).toBe("flyers");
  });

  it("takes the first value from a repeated param array instead of crashing", () => {
    // `?q=flyers&q=cards` reaches the page as string[]; old code called
    // `.trim()` on it and returned HTTP 500.
    expect(firstQueryValue(["flyers", "cards"])).toBe("flyers");
  });

  it("falls back to an empty string for missing/empty values", () => {
    expect(firstQueryValue(undefined)).toBe("");
    expect(firstQueryValue(null)).toBe("");
    expect(firstQueryValue([])).toBe("");
  });
});
