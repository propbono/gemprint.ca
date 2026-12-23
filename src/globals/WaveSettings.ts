import type { GlobalConfig } from "payload";
import { isAdminOrOperator } from "../payload/access";

/**
 * Single-instance Wave invoicing settings.
 *
 * Holds the operator-configurable Wave ids (business, HST 13% sales tax, the
 * one generic "Print order" product, and the payment account to record
 * payments against) plus the send/due defaults. The API token is deliberately
 * NOT stored here — it stays in the `WAVE_ACCESS_TOKEN` env var (a secret
 * never belongs in the DB). `businessId` also has a `WAVE_BUSINESS_ID` env
 * fallback so the client can answer `waveConfigured()` before this global is
 * saved.
 *
 * See README "Wave invoicing" for the exact Wave-side setup.
 */
export const WaveSettings: GlobalConfig = {
  slug: "wave-settings",
  label: "Wave Invoicing",
  admin: {
    group: "Payments",
    description:
      "Wave Accounting ids used to create invoices. The API token lives in the WAVE_ACCESS_TOKEN env var, never here.",
  },
  access: {
    read: isAdminOrOperator,
    update: isAdminOrOperator,
  },
  fields: [
    {
      name: "businessId",
      type: "text",
      admin: {
        description:
          "The Wave business id (opaque GraphQL ID). Falls back to the WAVE_BUSINESS_ID env var when empty.",
      },
    },
    {
      name: "hstSalesTaxId",
      type: "text",
      admin: {
        description:
          "The Wave SalesTax id for HST 13% (Ontario, place of supply = delivery province).",
      },
    },
    {
      name: "productId",
      type: "text",
      admin: {
        description:
          'The one generic Wave product ("Print order") used for every invoice line.',
      },
    },
    {
      name: "paymentAccountId",
      type: "text",
      admin: {
        description:
          "The Wave account (CASH_AND_BANK or a clearing account) to record payments against.",
      },
    },
    {
      name: "sendEmail",
      type: "checkbox",
      defaultValue: false,
      admin: {
        description:
          "Off by default — Wave does not email invoices; download the PDF from the account page or send it ourselves. Enable only if Wave's emailSendEnabled is turned on.",
      },
    },
    {
      name: "dueDays",
      type: "number",
      min: 0,
      defaultValue: 0,
      admin: {
        description:
          "Due in N days from the invoice date. 0 = due on receipt (invoice date).",
      },
    },
  ],
};
