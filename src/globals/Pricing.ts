import type { GlobalConfig } from "payload";
import { pricingAffectsStorefront } from "../lib/pricing-revalidate";
import { DEFAULT_MARKUP } from "../lib/storefront";
import { revalidateStorefrontCache } from "../lib/storefront-revalidate";
import { isAdminOrOperator } from "../payload/access";

/**
 * Single-instance pricing + shipping settings.
 *
 * - `defaultMarkup` — applied to a product's SinaLite price when the product
 *   has no per-product `markup` override. The storefront price formula lives
 *   in `computeStorefrontPrice` (src/lib/storefront.ts):
 *   round(sinaLitePrice x markup).
 * - Shipping — the storefront applies the GTA-vs-rest-of-Ontario-vs-outside
 *   split from these stored numbers using a postal-code rule (M/L prefixes =
 *   GTA, other Ontario prefixes = Ontario rate, any other valid Canadian
 *   postal code = outside Ontario rate). Payload only stores the numbers.
 *   Storefront shipping = flat rate + sum(item shippingSurcharge), waived when
 *   subtotal >= freeShippingThreshold.
 */
export const Pricing: GlobalConfig = {
  slug: "pricing",
  hooks: {
    afterChange: [
      async ({ doc, previousDoc }) => {
        // Price-refresh bookkeeping writes change nothing the storefront renders.
        if (!pricingAffectsStorefront(previousDoc, doc)) return;
        await revalidateStorefrontCache();
      },
    ],
  },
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
      name: "shippingFlatRateOutsideOntario",
      type: "number",
      required: true,
      min: 0,
      defaultValue: 75,
      admin: {
        description:
          "Flat shipping cost (CAD) for Canadian addresses outside Ontario.",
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
        "Flat-rate shipping: Toronto + GTA $20, rest of Ontario $25, outside Ontario $75. Free over $250.",
      admin: {
        description: "Short coverage wording shown alongside shipping rates.",
      },
    },
    {
      name: "priceRefreshDays",
      type: "select",
      required: true,
      defaultValue: "1",
      options: [
        { label: "Every night (1 day)", value: "1" },
        { label: "Every 3 days", value: "3" },
        { label: "Every 7 days", value: "7" },
      ],
      admin: {
        disabled: true,
        description:
          "How often a stale cached row self-heals on use. The nightly refresh cron is retired; this field is kept for stored data and the on-demand stale-row check.",
      },
    },
    {
      name: "lastPriceRefreshAt",
      type: "date",
      admin: {
        readOnly: true,
        hidden: true,
        description: "When the last SinaLite price-cache refresh completed.",
      },
    },
    {
      name: "lastPriceRefreshSummary",
      type: "textarea",
      admin: {
        readOnly: true,
        hidden: true,
        description:
          "Summary of the last completed refresh (rows refreshed, errors, products scanned).",
      },
    },
    {
      name: "priceRefreshCursor",
      type: "text",
      admin: {
        readOnly: true,
        hidden: true,
        description:
          "Batch continuation cursor (last processed row id) for the stale-row refresh phase.",
      },
    },
    {
      name: "priceFromCursor",
      type: "text",
      admin: {
        readOnly: true,
        hidden: true,
        description:
          "Batch continuation cursor (productId:offset:minPrice) for the from-price min scan.",
      },
    },
  ],
};
