import { describe, expect, it } from "vitest";
import {
  PRICING_STOREFRONT_FIELDS,
  pricingAffectsStorefront,
} from "./pricing-revalidate";

const BASE = {
  defaultMarkup: 1.6,
  shippingFlatRateGTA: 20,
  shippingFlatRateOntario: 25,
  shippingFlatRateOutsideOntario: 75,
  freeShippingThreshold: 250,
  shippingNote: "Flat-rate shipping",
  priceRefreshDays: "1",
  lastPriceRefreshAt: "2026-01-15T07:00:00.000Z",
  lastPriceRefreshSummary: "rows refreshed: 0",
  priceRefreshCursor: null,
  priceFromCursor: null,
};

describe("pricingAffectsStorefront", () => {
  it("ignores the nightly refresh bookkeeping fields", () => {
    expect(
      pricingAffectsStorefront(BASE, {
        ...BASE,
        lastPriceRefreshAt: "2026-01-16T07:00:00.000Z",
        lastPriceRefreshSummary: "rows refreshed: 120",
        priceRefreshCursor: "4821",
        priceFromCursor: "55:0",
      })
    ).toBe(false);
  });

  it("treats an identical save as no storefront change", () => {
    expect(pricingAffectsStorefront(BASE, { ...BASE })).toBe(false);
  });

  it("revalidates when any storefront-facing field changes", () => {
    for (const field of PRICING_STOREFRONT_FIELDS) {
      const changed = { ...BASE, [field]: "changed" };
      expect(pricingAffectsStorefront(BASE, changed)).toBe(true);
    }
  });

  it("revalidates when previous state is unknown (first save)", () => {
    expect(pricingAffectsStorefront(null, BASE)).toBe(true);
    expect(pricingAffectsStorefront(undefined, BASE)).toBe(true);
  });
});
