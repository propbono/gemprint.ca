/**
 * Pure checkout helpers: shipping bands, HST/totals, order-number sequencing
 * and checkout input validation.
 *
 * Everything here is side-effect free so it can be unit-tested without Payload,
 * SinaLite or a database. The live checkout route/action (see
 * `src/actions/checkout.ts`) re-quotes each line server-side and only then
 * calls these helpers with the server-computed values.
 */

import { z } from "zod";
import { roundMoney } from "@/lib/money";

/** Ontario HST is 13%. */
export const HST_RATE = 0.13;

/** Re-exported for existing checkout consumers; canonical home is `@/lib/money`. */
export { roundMoney };

/**
 * Canadian postal code, e.g. "M6G 3Y9". The first letter cannot be D, F, I,
 * O, Q, U, W or Z; the middle separator (space or hyphen) is optional.
 */
const CANADIAN_POSTAL_CODE_PATTERN =
  /^[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z][ -]?\d[ABCEGHJ-NPRSTV-Z]\d$/;

export function isValidCanadianPostalCode(input: string): boolean {
  return CANADIAN_POSTAL_CODE_PATTERN.test(input.trim().toUpperCase());
}

/** Uppercase, strip spaces/hyphens: "M6G 3Y9" -> "M6G3Y9". */
export function normalizePostalCode(input: string): string {
  return input.trim().toUpperCase().replace(/[ -]/g, "");
}

export type ShippingBand = "gta" | "ontario" | "outside" | "invalid";

const ONTARIO_PREFIXES = new Set(["K", "L", "M", "N", "P"]);
const GTA_PREFIXES = new Set(["L", "M"]);

/**
 * Classifies an Ontario-relevant shipping band from a postal code:
 * - M or L prefix -> GTA flat rate
 * - K, N or P prefix -> rest-of-Ontario flat rate
 * - any other valid Canadian postal code -> outside Ontario flat rate
 * - anything unparseable -> invalid
 */
export function ontarioShippingBand(postalCode: string): ShippingBand {
  if (!isValidCanadianPostalCode(postalCode)) return "invalid";
  const prefix = normalizePostalCode(postalCode).charAt(0);
  if (GTA_PREFIXES.has(prefix)) return "gta";
  if (ONTARIO_PREFIXES.has(prefix)) return "ontario";
  return "outside";
}

export type ShippingPricing = {
  shippingFlatRateGTA: number;
  shippingFlatRateOntario: number;
  shippingFlatRateOutsideOntario: number;
  freeShippingThreshold: number;
};

export const DEFAULT_SHIPPING_PRICING: ShippingPricing = {
  shippingFlatRateGTA: 20,
  shippingFlatRateOntario: 25,
  shippingFlatRateOutsideOntario: 75,
  freeShippingThreshold: 250,
};

/** Used when a stored pricing row predates `shippingFlatRateOutsideOntario`. */
export const DEFAULT_OUTSIDE_ONTARIO_FLAT_RATE = 75;

export type ShippingResult =
  | {
      ok: true;
      band: "gta" | "ontario" | "outside";
      rate: number;
      waived: boolean;
    }
  | { ok: false; reason: "invalid-postal-code" };

/**
 * Shipping = flat rate (by band) + sum of per-product surcharges, and the
 * whole amount is waived when the subtotal meets the free-shipping threshold.
 * Any valid Canadian postal code outside Ontario ships at the flat outside
 * rate.
 */
export function computeShipping(input: {
  pricing: ShippingPricing;
  subtotal: number;
  surcharges: number[];
  postalCode: string;
}): ShippingResult {
  const band = ontarioShippingBand(input.postalCode);
  if (band === "invalid") return { ok: false, reason: "invalid-postal-code" };

  const flatRate =
    band === "gta"
      ? input.pricing.shippingFlatRateGTA
      : band === "ontario"
        ? input.pricing.shippingFlatRateOntario
        : (input.pricing.shippingFlatRateOutsideOntario ??
          DEFAULT_OUTSIDE_ONTARIO_FLAT_RATE);
  const surchargeTotal = input.surcharges.reduce((sum, surcharge) => {
    const safe = Number.isFinite(surcharge) ? surcharge : 0;
    return sum + Math.max(0, safe);
  }, 0);

  const waived =
    roundMoney(input.subtotal) >= input.pricing.freeShippingThreshold;
  const rate = waived ? 0 : roundMoney(flatRate + surchargeTotal);

  return { ok: true, band, rate, waived };
}

export type OrderTotals = {
  /** Taxable subtotal: print lines plus any "Design it for me" fees. */
  subtotal: number;
  tax: number;
  shipping: number;
  total: number;
};

/**
 * HST is shown separately and computed on the taxable base (subtotal +
 * shipping). The subtotal already includes any design-service fees.
 * The Wave invoice is the authoritative tax document — this storefront total
 * is only an estimate that accompanies the order.
 */
export function computeTotals(subtotal: number, shipping: number): OrderTotals {
  const safeSubtotal = roundMoney(subtotal);
  const safeShipping = roundMoney(shipping);
  const tax = roundMoney((safeSubtotal + safeShipping) * HST_RATE);
  return {
    subtotal: safeSubtotal,
    tax,
    shipping: safeShipping,
    total: roundMoney(safeSubtotal + tax + safeShipping),
  };
}

export type OrderTotalsWithDiscount = OrderTotals & { discount: number };

/**
 * Totals with an operator-entered order-level discount. The discount reduces
 * the merchandise subtotal before HST; shipping is unchanged and remains
 * taxable, so a zero discount yields exactly the same result as
 * `computeTotals`. The discount is clamped to `[0, subtotal]`, so the
 * discounted total can never go negative.
 */
export function computeTotalsWithDiscount(
  subtotal: number,
  shipping: number,
  discountAmount: number
): OrderTotalsWithDiscount {
  const safeSubtotal = roundMoney(subtotal);
  const safeShipping = roundMoney(shipping);
  const rawDiscount = roundMoney(discountAmount);
  const discount = Math.min(Math.max(rawDiscount, 0), safeSubtotal);
  const tax = roundMoney((safeSubtotal - discount + safeShipping) * HST_RATE);
  return {
    subtotal: safeSubtotal,
    discount,
    tax,
    shipping: safeShipping,
    total: roundMoney(safeSubtotal - discount + tax + safeShipping),
  };
}

/**
 * Last order number used by the legacy order-management system. The Payload
 * storefront continues the same single `GEM-####` series after it, so
 * `GEM-1530` is the first online order even on an empty orders table.
 * Overridable via the `ORDER_NUMBER_FLOOR` environment variable.
 */
export const ORDER_NUMBER_FLOOR = 1529;

function orderNumberFloor(): number {
  const raw =
    typeof process !== "undefined" ? process.env.ORDER_NUMBER_FLOOR : undefined;
  const parsed = Number.parseInt(raw ?? "", 10);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : ORDER_NUMBER_FLOOR;
}

/** `GEM-1530` from a single sequence number (zero-padded to 4 digits). */
export function formatOrderNumber(sequence: number): string {
  return `GEM-${String(sequence).padStart(4, "0")}`;
}

/**
 * Next sequence in the single `GEM-####` series: the maximum existing GEM
 * sequence plus one, floored at the legacy system's last number (so the first
 * order is `GEM-1530`). Legacy `GP-…` and malformed numbers are ignored. The
 * caller retries on a unique-constraint collision.
 */
export function computeNextOrderNumber(existingOrderNumbers: string[]): string {
  const pattern = /^GEM-(\d+)$/;
  let maxSequence = orderNumberFloor();
  for (const number of existingOrderNumbers) {
    const match = pattern.exec(number);
    if (!match) continue;
    const sequence = Number.parseInt(match[1], 10);
    if (Number.isInteger(sequence) && sequence > maxSequence) {
      maxSequence = sequence;
    }
  }
  return formatOrderNumber(maxSequence + 1);
}

export const checkoutLineSchema = z.object({
  productId: z.number().int().positive(),
  variantId: z.string().trim().min(1).max(200),
  optionIds: z.array(z.number().int()).max(50),
  quantity: z.number().int().positive(),
  /** "Design it for me" add-on choice; the fee is computed server-side. */
  designService: z.boolean().optional().default(false),
  printFileId: z.number().int().positive().nullish(),
  uploadToken: z.string().trim().min(1).max(256).nullish(),
  /**
   * True when the customer's PDF was over the 64 MB upload limit. Satisfies the
   * artwork gate; staff expect the artwork by email after the order exists.
   * This is a customer declaration only — the oversized file is never uploaded,
   * so the server cannot measure it and must rely on the operator note the
   * order stores as the follow-up trigger.
   */
  artworkEmailRequired: z.boolean().optional().default(false),
  notes: z.string().trim().max(2000).nullish(),
});

export const checkoutContactSchema = z.object({
  name: z.string().trim().min(1).max(200),
  email: z.string().trim().email().max(200),
  phone: z.string().trim().min(1).max(40),
});

export const CANADIAN_PROVINCES = [
  "AB",
  "BC",
  "MB",
  "NB",
  "NL",
  "NS",
  "NT",
  "NU",
  "ON",
  "PE",
  "QC",
  "SK",
  "YT",
] as const;

const addressBaseSchema = z.object({
  recipient: z.string().trim().min(1).max(200),
  line1: z.string().trim().min(1).max(200),
  line2: z.string().trim().max(200).optional().default(""),
  city: z.string().trim().min(1).max(100),
  province: z.enum(CANADIAN_PROVINCES),
  country: z.string().trim().min(1).max(100).default("Canada"),
});

export const checkoutAddressSchema = addressBaseSchema.extend({
  postalCode: z
    .string()
    .trim()
    .min(1)
    .max(10)
    .refine(isValidCanadianPostalCode, {
      message: "Enter a valid Canadian postal code (e.g. M6G 3Y9).",
    }),
});

/** Delivery method — free in-shop pickup or Canada-wide shipping. */
export const DELIVERY_METHODS = ["shipping", "pickup"] as const;

export type DeliveryMethod = (typeof DELIVERY_METHODS)[number];

export const checkoutPayloadSchema = z
  .object({
    lines: z.array(checkoutLineSchema).min(1).max(100),
    contact: checkoutContactSchema,
    deliveryMethod: z.enum(DELIVERY_METHODS).default("shipping"),
    shippingAddress: checkoutAddressSchema.optional(),
    billingSameAsShipping: z.boolean().default(true),
    billingAddress: checkoutAddressSchema.optional(),
  })
  .superRefine((data, ctx) => {
    if (data.deliveryMethod === "shipping" && !data.shippingAddress) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["shippingAddress"],
        message: "A shipping address is required for delivery.",
      });
    }
    if (!(data.billingSameAsShipping || data.billingAddress)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["billingAddress"],
        message: "Billing address is required when it differs from shipping.",
      });
    }
  });

export type CheckoutLine = z.infer<typeof checkoutLineSchema>;
export type CheckoutContact = z.infer<typeof checkoutContactSchema>;
export type CheckoutAddress = z.infer<typeof checkoutAddressSchema>;
export type CheckoutPayload = z.infer<typeof checkoutPayloadSchema>;
