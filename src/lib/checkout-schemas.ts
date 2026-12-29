import { CANADIAN_PROVINCES, isValidCanadianPostalCode } from "@/lib/checkout";
import { z } from "zod";

/**
 * Server-side zod schemas for checkout input validation (and the client
 * checkout form's address schema).
 *
 * Kept out of `src/lib/checkout.ts` on purpose: that module holds pure,
 * zod-free helpers imported by client components (e.g. `HST_RATE` in
 * `cart-view.tsx`), and a top-level `zod` import there pulled the whole
 * ~31 KB zod runtime into the initial layout chunk of every storefront route.
 * Import schemas from this module instead.
 */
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
