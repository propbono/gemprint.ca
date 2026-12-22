import { describe, expect, it } from "vitest";
import {
  HST_RATE,
  checkoutPayloadSchema,
  computeNextOrderNumber,
  computeShipping,
  computeTotals,
  formatOrderNumber,
  isValidCanadianPostalCode,
  normalizePostalCode,
  ontarioShippingBand,
  roundMoney,
} from "./checkout";

const PRICING = {
  shippingFlatRateGTA: 20,
  shippingFlatRateOntario: 25,
  freeShippingThreshold: 250,
};

describe("isValidCanadianPostalCode", () => {
  it("accepts Ontario postal codes with and without separators", () => {
    expect(isValidCanadianPostalCode("M6G 3Y9")).toBe(true);
    expect(isValidCanadianPostalCode("m6g3y9")).toBe(true);
    expect(isValidCanadianPostalCode("L5V 2Y6")).toBe(true);
    expect(isValidCanadianPostalCode("K1A 0A9")).toBe(true);
  });

  it("rejects malformed postal codes", () => {
    expect(isValidCanadianPostalCode("12345")).toBe(false);
    expect(isValidCanadianPostalCode("M6G3Y")).toBe(false);
    expect(isValidCanadianPostalCode("D6G 3Y9")).toBe(false);
    expect(isValidCanadianPostalCode("")).toBe(false);
  });
});

describe("normalizePostalCode", () => {
  it("uppercases and strips separators", () => {
    expect(normalizePostalCode(" m6g-3y9 ")).toBe("M6G3Y9");
  });
});

describe("ontarioShippingBand", () => {
  it("classifies GTA (M/L), rest of Ontario, outside and invalid", () => {
    expect(ontarioShippingBand("M6G 3Y9")).toBe("gta");
    expect(ontarioShippingBand("L5V 2Y6")).toBe("gta");
    expect(ontarioShippingBand("K1A 0A9")).toBe("ontario");
    expect(ontarioShippingBand("N2L 3G1")).toBe("ontario");
    expect(ontarioShippingBand("V6B 1A1")).toBe("outside");
    expect(ontarioShippingBand("90210")).toBe("invalid");
  });
});

describe("computeShipping", () => {
  it("charges the GTA flat rate plus surcharges", () => {
    const result = computeShipping({
      pricing: PRICING,
      subtotal: 100,
      surcharges: [5, 0],
      postalCode: "M6G 3Y9",
    });
    expect(result).toEqual({ ok: true, band: "gta", rate: 25, waived: false });
  });

  it("charges the Ontario flat rate plus surcharges", () => {
    const result = computeShipping({
      pricing: PRICING,
      subtotal: 100,
      surcharges: [0, 0],
      postalCode: "K1A 0A9",
    });
    expect(result).toEqual({
      ok: true,
      band: "ontario",
      rate: 25,
      waived: false,
    });
  });

  it("waives shipping at the free-shipping threshold", () => {
    const result = computeShipping({
      pricing: PRICING,
      subtotal: 250,
      surcharges: [50],
      postalCode: "M6G 3Y9",
    });
    expect(result).toEqual({ ok: true, band: "gta", rate: 0, waived: true });
  });

  it("waives shipping above the free-shipping threshold", () => {
    const result = computeShipping({
      pricing: PRICING,
      subtotal: 300,
      surcharges: [50],
      postalCode: "L5V 2Y6",
    });
    expect(result).toEqual({ ok: true, band: "gta", rate: 0, waived: true });
  });

  it("blocks checkout outside Ontario", () => {
    const result = computeShipping({
      pricing: PRICING,
      subtotal: 100,
      surcharges: [],
      postalCode: "V6B 1A1",
    });
    expect(result).toEqual({ ok: false, reason: "outside-ontario" });
  });

  it("rejects an invalid postal code", () => {
    const result = computeShipping({
      pricing: PRICING,
      subtotal: 100,
      surcharges: [],
      postalCode: "12345",
    });
    expect(result).toEqual({ ok: false, reason: "invalid-postal-code" });
  });

  it("ignores negative or non-finite surcharges", () => {
    const result = computeShipping({
      pricing: PRICING,
      subtotal: 100,
      surcharges: [-10, Number.NaN],
      postalCode: "M6G 3Y9",
    });
    expect(result).toEqual({ ok: true, band: "gta", rate: 20, waived: false });
  });
});

describe("computeTotals", () => {
  it("computes 13% HST on subtotal + shipping and rounds to cents", () => {
    const totals = computeTotals(100, 20);
    expect(totals.subtotal).toBe(100);
    expect(totals.tax).toBe(15.6);
    expect(totals.shipping).toBe(20);
    expect(totals.total).toBe(135.6);
  });

  it("rounds HST and totals to the nearest cent", () => {
    expect(computeTotals(33.33, 0).tax).toBe(4.33);
    expect(computeTotals(19.99, 5.5).total).toBe(28.8);
  });

  it("produces a zero total for a zero subtotal", () => {
    expect(computeTotals(0, 0)).toEqual({
      subtotal: 0,
      tax: 0,
      shipping: 0,
      total: 0,
    });
  });

  it("keeps HST_RATE at 13%", () => {
    expect(HST_RATE).toBe(0.13);
  });
});

describe("roundMoney", () => {
  it("rounds half-up to cents", () => {
    expect(roundMoney(1.005)).toBe(1.01);
    expect(roundMoney(1.004)).toBe(1);
    expect(roundMoney(0.1 + 0.2)).toBe(0.3);
  });

  it("returns 0 for non-finite values", () => {
    expect(roundMoney(Number.NaN)).toBe(0);
    expect(roundMoney(Number.POSITIVE_INFINITY)).toBe(0);
  });
});

describe("order numbers", () => {
  it("formats a year + sequence", () => {
    expect(formatOrderNumber(2026, 1)).toBe("GP-2026-0001");
    expect(formatOrderNumber(2026, 999)).toBe("GP-2026-0999");
    expect(formatOrderNumber(2026, 1000)).toBe("GP-2026-1000");
  });

  it("starts at 0001 for an empty year", () => {
    expect(computeNextOrderNumber([], 2026)).toBe("GP-2026-0001");
  });

  it("increments the max sequence for the year", () => {
    expect(
      computeNextOrderNumber(
        ["GP-2026-0001", "GP-2026-0002", "GP-2025-0099"],
        2026
      )
    ).toBe("GP-2026-0003");
  });

  it("ignores malformed and other-year numbers", () => {
    expect(
      computeNextOrderNumber(["GP-2025-0005", "MANUAL-1", "GP-2026-"], 2026)
    ).toBe("GP-2026-0001");
  });

  it("carries across 9", () => {
    expect(computeNextOrderNumber(["GP-2026-0009"], 2026)).toBe("GP-2026-0010");
  });
});

describe("checkoutPayloadSchema", () => {
  const validPayload = {
    lines: [
      {
        productId: 1,
        variantId: "1234",
        optionIds: [4],
        quantity: 250,
        notes: "Please call before printing.",
      },
    ],
    contact: {
      name: "Jane Doe",
      email: "jane@example.com",
      phone: "416-555-1234",
    },
    shippingAddress: {
      recipient: "Jane Doe",
      line1: "315 Lambertlodge Ave",
      city: "Toronto",
      province: "ON",
      postalCode: "M6G 3Y9",
      country: "Canada",
    },
  };

  it("accepts a valid payload", () => {
    expect(checkoutPayloadSchema.safeParse(validPayload).success).toBe(true);
  });

  it("rejects an empty cart", () => {
    const result = checkoutPayloadSchema.safeParse({
      ...validPayload,
      lines: [],
    });
    expect(result.success).toBe(false);
  });

  it("rejects an invalid postal code", () => {
    const result = checkoutPayloadSchema.safeParse({
      ...validPayload,
      shippingAddress: { ...validPayload.shippingAddress, postalCode: "90210" },
    });
    expect(result.success).toBe(false);
  });

  it("carries the design-service boolean choice and defaults it off", () => {
    const withDesign = checkoutPayloadSchema.safeParse({
      ...validPayload,
      lines: [{ ...validPayload.lines[0], designService: true }],
    });
    expect(withDesign.success).toBe(true);
    if (withDesign.success) {
      expect(withDesign.data.lines[0].designService).toBe(true);
    }

    const without = checkoutPayloadSchema.safeParse(validPayload);
    expect(without.success).toBe(true);
    if (without.success) {
      expect(without.data.lines[0].designService).toBe(false);
    }
  });

  it("strips a client-supplied design fee amount (never trusted)", () => {
    const result = checkoutPayloadSchema.safeParse({
      ...validPayload,
      lines: [
        {
          ...validPayload.lines[0],
          designService: true,
          designFee: 0.01,
        },
      ],
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.lines[0]).not.toHaveProperty("designFee");
    }
  });

  it("rejects a non-integer product id", () => {
    const result = checkoutPayloadSchema.safeParse({
      ...validPayload,
      lines: [{ ...validPayload.lines[0], productId: 1.5 }],
    });
    expect(result.success).toBe(false);
  });

  it("rejects a missing contact email", () => {
    const result = checkoutPayloadSchema.safeParse({
      ...validPayload,
      contact: { ...validPayload.contact, email: "not-an-email" },
    });
    expect(result.success).toBe(false);
  });

  it("accepts billing same as shipping without a billing address", () => {
    const result = checkoutPayloadSchema.safeParse({
      ...validPayload,
      billingSameAsShipping: true,
    });
    expect(result.success).toBe(true);
  });

  it("accepts a separate billing address when billing differs", () => {
    const result = checkoutPayloadSchema.safeParse({
      ...validPayload,
      billingSameAsShipping: false,
      billingAddress: {
        ...validPayload.shippingAddress,
        line1: "1 Yonge St",
        postalCode: "M5E 1W7",
      },
    });
    expect(result.success).toBe(true);
  });

  it("rejects a non-Canadian billing address (billing is Canada-only)", () => {
    const result = checkoutPayloadSchema.safeParse({
      ...validPayload,
      billingSameAsShipping: false,
      billingAddress: {
        ...validPayload.shippingAddress,
        line1: "350 Fifth Avenue",
        city: "New York",
        province: "NY",
        postalCode: "10118",
        country: "United States",
      },
    });
    expect(result.success).toBe(false);
  });

  it("rejects a missing billing address when billing differs", () => {
    const result = checkoutPayloadSchema.safeParse({
      ...validPayload,
      billingSameAsShipping: false,
    });
    expect(result.success).toBe(false);
  });
});
