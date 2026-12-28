import { describe, expect, it } from "vitest";
import {
  DEFAULT_DESIGN_FEE,
  DESIGN_FEE_BY_SLUG,
  formatDesignFee,
  normalizeDesignFee,
  resolveDesignFee,
} from "./design-service";

describe("resolveDesignFee", () => {
  it("uses the category's stored designFee when set (admin-editable)", () => {
    expect(resolveDesignFee({ slug: "business-cards", designFee: 30 })).toBe(
      30
    );
    expect(
      resolveDesignFee({ slug: "some-new-category", designFee: 17.5 })
    ).toBe(17.5);
  });

  it("respects an explicit 0 fee (free design) instead of falling back", () => {
    expect(resolveDesignFee({ slug: "business-cards", designFee: 0 })).toBe(0);
  });

  it("falls back to the standard launch fee by slug when no fee is stored", () => {
    expect(resolveDesignFee({ slug: "business-cards", designFee: null })).toBe(
      25
    );
    expect(resolveDesignFee({ slug: "flyers" })).toBe(40);
    expect(resolveDesignFee({ slug: "real-estate-signs" })).toBe(40);
    expect(resolveDesignFee({ slug: "banners-signage" })).toBe(40);
  });

  it("falls back to $49 for everything else", () => {
    expect(resolveDesignFee({ slug: "postcards" })).toBe(49);
    expect(resolveDesignFee({ slug: "brochures" })).toBe(49);
    expect(resolveDesignFee({ slug: "ncr-forms" })).toBe(49);
    expect(resolveDesignFee({ slug: "door-hangers" })).toBe(49);
    expect(resolveDesignFee({ slug: "promotional-products" })).toBe(49);
    expect(resolveDesignFee({ slug: "brand-new" })).toBe(49);
    expect(resolveDesignFee(null)).toBe(49);
    expect(resolveDesignFee(undefined)).toBe(49);
    expect(DEFAULT_DESIGN_FEE).toBe(49);
  });

  it("ignores negative or non-finite stored fees", () => {
    expect(resolveDesignFee({ slug: "flyers", designFee: -5 })).toBe(40);
    expect(resolveDesignFee({ slug: "flyers", designFee: Number.NaN })).toBe(
      40
    );
  });

  it("matches the captain's standard fee table", () => {
    expect(DESIGN_FEE_BY_SLUG["business-cards"]).toBe(25);
    expect(DESIGN_FEE_BY_SLUG.flyers).toBe(40);
    expect(DESIGN_FEE_BY_SLUG["real-estate-signs"]).toBe(40);
    expect(DESIGN_FEE_BY_SLUG["banners-signage"]).toBe(40);
    expect(DESIGN_FEE_BY_SLUG["door-hangers"]).toBe(49);
  });
});

describe("formatDesignFee", () => {
  it("shows whole dollars without decimals and fractional fees with two", () => {
    expect(formatDesignFee(25)).toBe("$25");
    expect(formatDesignFee(40)).toBe("$40");
    expect(formatDesignFee(49)).toBe("$49");
    expect(formatDesignFee(12.5)).toBe("$12.50");
  });

  it("falls back to the default fee for invalid input", () => {
    expect(formatDesignFee(Number.NaN)).toBe("$49");
    expect(formatDesignFee(-1)).toBe("$49");
  });
});

describe("normalizeDesignFee", () => {
  it("keeps valid non-negative numbers and defaults otherwise", () => {
    expect(normalizeDesignFee(25)).toBe(25);
    expect(normalizeDesignFee(0)).toBe(0);
    expect(normalizeDesignFee(null)).toBe(49);
    expect(normalizeDesignFee(undefined)).toBe(49);
    expect(normalizeDesignFee(-3)).toBe(49);
  });
});
