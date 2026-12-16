import type { GlobalConfig } from "payload";
import { DEFAULT_MARKUP } from "../lib/storefront";
import { isAdminOrOperator } from "../payload/access";

/**
 * Single-instance pricing + shipping settings.
 *
 * - `defaultMarkup` — applied to a product's SinaLite price when the product
 *   has no per-product `markup` override. The storefront price formula lives
 *   in `computeStorefrontPrice` (src/lib/storefront.ts):
 *   round(sinaLitePrice x markup).
 * - Shipping — the storefront applies the GTA-vs-rest-of-Ontario split from
 *   these stored numbers using a postal-code rule (M/L prefixes = GTA, other
 *   Ontario prefixes = Ontario rate). Payload only stores the three numbers.
 *   Storefront shipping = flat rate + sum(item shippingSurcharge), waived when
 *   subtotal >= freeShippingThreshold.
 */
export const Pricing: GlobalConfig = {
  slug: "pricing",
  label: "Pricing & Shipping",
  admin: {
    group: "Settings",
  },
  access: {
    read: isAdminOrOperator,
    update: isAdminOrOperator,
  },
  fields: [
    {
      name: "defaultMarkup",
      type: "number",
      required: true,
      min: 1,
      defaultValue: DEFAULT_MARKUP,
      admin: {
        description:
          "Multiplier applied to a product's SinaLite base price when the product has no per-product markup override.",
      },
    },
    {
      name: "shippingFlatRateGTA",
      type: "number",
      required: true,
      min: 0,
      defaultValue: 20,
      admin: {
        description: "Flat shipping cost (CAD) for Toronto + GTA.",
      },
    },
    {
      name: "shippingFlatRateOntario",
      type: "number",
      required: true,
      min: 0,
      defaultValue: 25,
      admin: {
        description: "Flat shipping cost (CAD) for the rest of Ontario.",
      },
    },
    {
      name: "freeShippingThreshold",
      type: "number",
      required: true,
      min: 0,
      defaultValue: 250,
      admin: {
        description: "Order subtotal at or above which shipping is waived.",
      },
    },
    {
      name: "shippingNote",
      type: "textarea",
      defaultValue:
        "Flat-rate shipping: Toronto + GTA $20, rest of Ontario $25. Free over $250.",
      admin: {
        description: "Short coverage wording shown alongside shipping rates.",
      },
    },
  ],
};
