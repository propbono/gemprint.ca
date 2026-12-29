import type { CollectionConfig, Condition } from "payload";
import { ORDER_SIDEBAR_COLLAPSIBLE_STYLE } from "../components/admin/sidebar-section-style";
import { validateTrackingUrl } from "../lib/tracking";
import {
  customerOrdersWhere,
  isAdminOrOperator,
  isOwnClientOrderOrOperator,
} from "../payload/access";
import { orderArtworkEndpoints } from "../payload/order-artwork-endpoints";
import { orderCatalogueEndpoints } from "../payload/order-catalogue-endpoints";
import { applyOrderCreateDefaults } from "../payload/order-defaults";
import { orderEmailEndpoints } from "../payload/order-email-endpoints";
import { orderPaymentEventsEndpoints } from "../payload/order-payment-events-endpoints";
import { preventDeletingPaidOrInvoicedOrder } from "../payload/order-delete-guard";
import {
  preserveReadOnlyOrderFields,
  recalculateOrderItems,
  validateDiscountValue,
} from "../payload/order-items-pricing";
import { enforceJobStatusLifecycle } from "../payload/order-lifecycle";
import {
  assignOrderNumberBeforeValidate,
  validateOrderNumber,
} from "../payload/order-number";
import { orderQuoteEndpoints } from "../payload/order-quote-endpoints";
import { sendOrderStatusEmails } from "../payload/order-status-emails";
import { orderStatusEndpoints } from "../payload/order-status-endpoints";
import { orderWaveEndpoints } from "../payload/order-wave-endpoints";

/**
 * Orders — ONE table for both intake paths.
 *
 * - `channel: site` — created by the storefront checkout (see
 *   `src/actions/checkout.ts`).
 * - `channel: manual` — an operator enters a phone / walk-in / email order.
 *
 * JOB lifecycle (enforced by a `beforeChange` hook, see
 * `src/payload/order-lifecycle.ts`):
 *   quote -> paid -> in_production -> shipped -> delivered
 * with `on_hold` (pause/resume) and `cancelled` (terminal; `delivered` is also
 * terminal except for an operator's one-step back correction to `shipped`).
 *
 * INVOICE axis (`invoiceStatus`) mirrors the linked Wave invoice and is tracked
 * independently of the JOB axis — an order can be in production while its
 * invoice is still unpaid.
 *
 * ADMIN CREATE vs EDIT: the create form shows intake plus the sidebar
 * Discount & shipping section (so the operator can set an order-level discount
 * and shipping price at create); later-stage sections — Status & system,
 * Payment and Invoice (Wave)
 * — are hidden on create via `admin.condition` (operation !== "create") and
 * shown on
 * update. All required fields inside those hidden sections have defaults, and
 * `applyOrderCreateDefaults` (`src/payload/order-defaults.ts`) fills
 * `channel/jobStatus/invoiceStatus/paymentStatus/createdBy` before validation.
 * System-populated fields are `admin.readOnly` and preserved on update by
 * `preserveReadOnlyOrderFields`.
 *
 * ITEM PRICING: `items[].unitPrice` and `items[].lineTotal` are the PRINT price
 * only (lineTotal is the quoted total for the line's quantity). A chosen
 * "Design it for me" add-on is stored separately as `items[].designFee` (CAD,
 * 0 when not chosen) and is part of `totals.subtotal` — the Wave invoice
 * bills the sum of `designFee` as a separate "Design service" line.
 *
 * The items array is rendered by `OrderItemsField`
 * (`src/components/admin/order-items.tsx`), which loads ONE catalogue
 * snapshot (`GET /api/orders/order-catalogue`) and cascades Category ->
 * Product -> option groups -> Quantity in the browser. Operators can also
 * upload new artwork straight from a row via `POST /api/orders/artwork-upload/init`
 * + `.../finalize` (operator-only, the browser PUTs the PDF straight to
 * storage through the configured upload driver and finalize creates the
 * `print-files` record). The server re-validates the combination
 * and recomputes the price from `product-prices` in `recalculateOrderItems` —
 * client-submitted prices are never trusted.
 *
 * NUMBERING: `orderNumber` is the single `GEM-####` series shared by the
 * storefront and manual intake. Leaving it blank on create in the admin fills
 * in the next number via `assignOrderNumberBeforeValidate`
 * (`src/payload/order-number.ts`, which reuses `computeNextOrderNumber`); an
 * operator-typed number is kept as-is.
 *
 * DELETION: `preventDeletingPaidOrInvoicedOrder` (`src/payload/order-delete-guard.ts`)
 * refuses to hard-delete an order that has a recorded payment or a Wave
 * invoice, so a customer-facing number is never silently released — cancel it
 * with `jobStatus: "cancelled"` instead. Unpaid, un-invoiced orders may still
 * be deleted.
 */

/** Later-stage sections are hidden on create and visible when managing. */
const showOnUpdate: Condition = (_data, _sibling, { operation }) =>
  operation !== "create";

export const Orders: CollectionConfig = {
  slug: "orders",
  labels: {
    singular: "Order",
    plural: "Orders",
  },
  admin: {
    useAsTitle: "orderNumber",
    group: "Orders",
    // At-a-glance operator row: number, client, intake channel, job/payment/
    // invoice status, the grand total and the created date.
    defaultColumns: [
      "orderNumber",
      "client",
      "channel",
      "jobStatus",
      "paymentStatus",
      "invoiceStatus",
      "totals.total",
      "createdAt",
    ],
    // List search. Payload's built-in search builds a `{ like }` query per
    // listed field, which only works for text-like fields stored on `orders`
    // — so `orderNumber` is searchable, but a relationship (`client`) is not
    // (it stores an id, and Payload does not traverse into `clients.name` /
    // `clients.email`). Filtering by client is still available via the filter
    // UI. See README "Orders (operator cockpit)".
    listSearchableFields: ["orderNumber"],
  },
  defaultSort: "-createdAt",
  access: {
    // Operators see everything. A customer sees only their own client's orders.
    // This read function is the security boundary — Payload ANDs the returned
    // `where` with whatever query the caller sent.
    read: (args) => {
      if (isAdminOrOperator(args)) return true;
      if (args.req.user?.collection === "customers")
        return customerOrdersWhere(args);
      return false;
    },
    create: isAdminOrOperator,
    update: isAdminOrOperator,
    delete: isAdminOrOperator,
  },
  endpoints: [
    ...orderCatalogueEndpoints,
    ...orderArtworkEndpoints,
    ...orderQuoteEndpoints,
    ...orderWaveEndpoints,
    ...orderStatusEndpoints,
    ...orderEmailEndpoints,
    ...orderPaymentEventsEndpoints,
  ],
  hooks: {
    beforeValidate: [assignOrderNumberBeforeValidate, applyOrderCreateDefaults],
    beforeChange: [
      preserveReadOnlyOrderFields,
      recalculateOrderItems,
      enforceJobStatusLifecycle,
    ],
    afterChange: [sendOrderStatusEmails],
    beforeDelete: [preventDeletingPaidOrInvoicedOrder],
  },
  fields: [
    {
      name: "orderNumber",
      type: "text",
      // `required` is false so the admin form accepts a blank field on
      // create; `assignOrderNumberBeforeValidate` fills the next GEM number
      // before field validation runs. The field-level `validate` then rejects
      // a blank number (e.g. an update that tries to clear it) while
      // `unique: true` keeps the single-series uniqueness guard.
      required: false,
      unique: true,
      index: true,
      validate: validateOrderNumber,
      admin: {
        description:
          "Leave blank on create to use the next GEM number (e.g. GEM-1530). Overwrite it if you need a specific number.",
      },
    },
    {
      name: "channel",
      type: "select",
      required: true,
      defaultValue: "manual",
      options: [
        { label: "Site", value: "site" },
        { label: "Manual", value: "manual" },
      ],
    },
    {
      name: "jobStatusActions",
      type: "ui",
      label: "Job status",
      admin: {
        position: "sidebar",
        condition: showOnUpdate,
        components: {
          Field: "@/components/admin/order-status-panel#OrderStatusPanel",
        },
      },
    },
    {
      name: "waveInvoicingActions",
      type: "ui",
      label: "Wave invoice",
      admin: {
        position: "sidebar",
        condition: showOnUpdate,
        components: {
          Field: "@/components/admin/wave-invoice-panel#WaveInvoicePanel",
        },
      },
    },
    {
      name: "emailActions",
      type: "ui",
      label: "Emails",
      admin: {
        position: "sidebar",
        condition: showOnUpdate,
        components: {
          Field: "@/components/admin/order-emails-panel#OrderEmailsPanel",
        },
      },
    },
    {
      name: "paymentAttempts",
      type: "ui",
      label: "Payment attempts",
      admin: {
        position: "sidebar",
        condition: showOnUpdate,
        components: {
          Field:
            "@/components/admin/order-payment-events-panel#OrderPaymentEventsPanel",
        },
      },
    },
    {
      type: "collapsible",
      label: "Customer & delivery",
      fields: [
        {
          name: "client",
          type: "relationship",
          relationTo: "clients",
          required: true,
          index: true,
        },
        {
          name: "billingAddress",
          type: "relationship",
          relationTo: "addresses",
        },
        {
          name: "shippingAddress",
          type: "relationship",
          relationTo: "addresses",
        },
        {
          name: "notes",
          type: "textarea",
          access: {
            read: isAdminOrOperator,
          },
        },
      ],
    },
    {
      type: "collapsible",
      label: "Shipping & tracking",
      admin: {
        condition: showOnUpdate,
      },
      fields: [
        {
          name: "trackingCarrier",
          type: "text",
          admin: {
            description:
              "Shipping carrier (e.g. Canada Post, UPS, Purolator). Fill in when the order ships.",
          },
        },
        {
          name: "trackingNumber",
          type: "text",
          admin: {
            description:
              "The carrier's tracking number, shown to the customer once the order ships.",
          },
        },
        {
          name: "trackingUrl",
          type: "text",
          validate: validateTrackingUrl,
          admin: {
            description:
              "Optional tracking link (must start with http:// or https://). Shown to the customer as a Track shipment link.",
          },
        },
      ],
    },
    {
      type: "collapsible",
      label: "Items & artwork",
      fields: [
        {
          name: "items",
          type: "array",
          required: true,
          minRows: 1,
          admin: {
            description:
              "Pick each line from the catalogue: Category → Product → options → Quantity. The price is calculated from the sparse price cache (quoted once if missing) and re-checked on save.",
            components: {
              Field: "@/components/admin/order-items#OrderItemsField",
            },
          },
          fields: [
            {
              name: "product",
              type: "relationship",
              relationTo: "products",
              required: true,
            },
            {
              name: "quantity",
              type: "number",
              required: true,
              min: 1,
              defaultValue: 1,
            },
            {
              name: "options",
              type: "json",
            },
            {
              name: "unitPrice",
              type: "number",
              min: 0,
            },
            {
              name: "lineTotal",
              type: "number",
              min: 0,
              admin: {
                description:
                  "Print total for this line (excludes the design service fee)",
              },
            },
            {
              name: "designFee",
              type: "number",
              min: 0,
              admin: {
                description:
                  "Design service fee (CAD) — invoiced as a separate line",
              },
            },
            {
              name: "priceSource",
              type: "select",
              required: true,
              defaultValue: "catalog",
              options: [
                { label: "Catalog", value: "catalog" },
                { label: "Manual", value: "manual" },
              ],
            },
            {
              name: "printFile",
              type: "relationship",
              relationTo: "print-files",
            },
            {
              name: "artworkDownload",
              type: "ui",
              admin: {
                components: {
                  Field:
                    "@/components/admin/order-item-artwork#OrderItemArtworkDownload",
                },
              },
            },
            {
              name: "sinaLiteOrderId",
              type: "text",
              access: {
                read: isAdminOrOperator,
              },
              admin: {
                readOnly: true,
                description:
                  "Set automatically when the line is sent to SinaLite.",
              },
            },
            {
              name: "sinaLiteStatus",
              type: "text",
              access: {
                read: isAdminOrOperator,
              },
              admin: {
                readOnly: true,
                description: "SinaLite line status (system-populated).",
              },
            },
          ],
        },
      ],
    },
    {
      type: "collapsible",
      label: "Status & system",
      admin: {
        condition: showOnUpdate,
      },
      fields: [
        {
          name: "jobStatus",
          type: "select",
          required: true,
          defaultValue: "quote",
          admin: {
            description:
              "Use the Job status panel for lifecycle moves; this select stays available for corrections.",
          },
          options: [
            { label: "Quote", value: "quote" },
            { label: "Paid", value: "paid" },
            { label: "In production", value: "in_production" },
            { label: "Shipped", value: "shipped" },
            { label: "Delivered", value: "delivered" },
            { label: "On hold", value: "on_hold" },
            { label: "Cancelled", value: "cancelled" },
          ],
        },
        {
          name: "statusBeforeHold",
          type: "text",
          admin: {
            readOnly: true,
            description: "Set automatically when an order is put on hold.",
          },
          access: {
            read: isAdminOrOperator,
            create: () => false,
            update: () => false,
          },
        },
        {
          name: "createdBy",
          type: "relationship",
          relationTo: "users",
          index: true,
          admin: {
            readOnly: true,
            description:
              "Operator who created this order (null for site orders).",
          },
        },
      ],
    },
    {
      type: "collapsible",
      label: "Payment",
      admin: {
        condition: showOnUpdate,
      },
      fields: [
        {
          name: "paymentProvider",
          type: "text",
          admin: {
            description:
              "Provider id that confirmed this payment (e.g. stripe, paypal, interac). Free text so adding a rail never needs a schema change.",
          },
        },
        {
          name: "paymentStatus",
          type: "select",
          required: true,
          defaultValue: "unpaid",
          options: [
            { label: "Unpaid", value: "unpaid" },
            { label: "Pending", value: "pending" },
            { label: "Paid", value: "paid" },
            { label: "Failed", value: "failed" },
            { label: "Refunded", value: "refunded" },
          ],
        },
        {
          name: "paymentReference",
          type: "text",
          admin: {
            readOnly: true,
            description:
              "The provider's session / intent / order id for this payment.",
          },
        },
        {
          name: "paymentGross",
          type: "number",
          admin: {
            readOnly: true,
            description: "Gross amount the provider reported as paid.",
          },
        },
        {
          name: "paymentFee",
          type: "number",
          admin: {
            readOnly: true,
            description: "Processing fee the provider reported.",
          },
        },
        {
          name: "paidAt",
          type: "date",
          admin: {
            readOnly: true,
            description: "When payment was confirmed.",
          },
        },
        {
          name: "operatorPaymentConfirmed",
          type: "checkbox",
          defaultValue: false,
          access: {
            read: isAdminOrOperator,
            create: isAdminOrOperator,
            update: isAdminOrOperator,
          },
          admin: {
            readOnly: true,
            description:
              "Set automatically by Confirm payment received — the order is marked paid through the shared payment path.",
          },
        },
      ],
    },
    {
      type: "collapsible",
      label: "Totals",
      fields: [
        {
          name: "totals",
          type: "group",
          fields: [
            {
              name: "subtotal",
              type: "number",
              min: 0,
              admin: {
                readOnly: true,
                description:
                  "Recomputed on save: sum of line totals + design fees.",
              },
            },
            {
              name: "discount",
              type: "number",
              min: 0,
              admin: {
                readOnly: true,
                description:
                  "Recomputed on save: the order-level discount applied to the subtotal (0 when none).",
              },
            },
            {
              name: "tax",
              type: "number",
              min: 0,
              admin: {
                readOnly: true,
                description:
                  "Ontario HST (13%) on the discounted subtotal + shipping.",
              },
            },
            {
              name: "shipping",
              type: "number",
              min: 0,
              admin: {
                readOnly: true,
                description:
                  "Read-only here: enter the shipping price in the sidebar Discount & shipping section. Subtotal/discount/tax/total recompute around it on save.",
              },
            },
            {
              name: "total",
              type: "number",
              min: 0,
              admin: {
                readOnly: true,
                description: "Subtotal − discount + HST + shipping.",
              },
            },
          ],
        },
      ],
    },
    {
      type: "collapsible",
      label: "Discount & shipping",
      admin: {
        // Only the operator-editable pricing inputs live in the right-hand
        // sidebar: a top-level sidebar collapsible is the native Payload way
        // to move the top-level discount fields there, while the editable
        // shipping input is a custom `ui` field bound to `totals.shipping`
        // (the computed Totals group stays read-only in the main column).
        position: "sidebar",
        style: ORDER_SIDEBAR_COLLAPSIBLE_STYLE,
      },
      fields: [
        {
          // `totals.shipping` is nested in the main-column Totals group, so
          // this sidebar `ui` field renders the single editable number input
          // bound to that exact form path via `useField`.
          name: "sidebarShippingPrice",
          type: "ui",
          label: "Shipping price",
          admin: {
            components: {
              Field:
                "@/components/admin/sidebar-shipping-field#SidebarShippingField",
            },
          },
        },
        {
          name: "discountType",
          type: "select",
          defaultValue: "none",
          access: {
            read: isAdminOrOperator,
            create: isAdminOrOperator,
            update: isAdminOrOperator,
          },
          options: [
            { label: "None", value: "none" },
            { label: "Fixed amount", value: "amount" },
            { label: "Percent", value: "percent" },
          ],
          admin: {
            description:
              "Order-level discount applied on save. Operator/admin only; storefront checkout never sets it.",
          },
        },
        {
          name: "discountValue",
          type: "number",
          min: 0,
          validate: validateDiscountValue,
          access: {
            read: isAdminOrOperator,
            create: isAdminOrOperator,
            update: isAdminOrOperator,
          },
          admin: {
            description:
              "CAD amount or percent (0–100) depending on discount type.",
          },
        },
        {
          name: "discountReason",
          type: "text",
          access: {
            read: isAdminOrOperator,
            create: isAdminOrOperator,
            update: isAdminOrOperator,
          },
          admin: {
            description:
              "Operator note for this discount (shown in admin only).",
          },
        },
      ],
    },
    {
      type: "collapsible",
      label: "Invoice (Wave)",
      admin: {
        condition: showOnUpdate,
      },
      fields: [
        {
          name: "invoiceStatus",
          type: "select",
          required: true,
          defaultValue: "none",
          admin: {
            readOnly: true,
            description: "Mirrors the linked Wave invoice status.",
          },
          options: [
            { label: "None", value: "none" },
            { label: "Draft", value: "DRAFT" },
            { label: "Saved", value: "SAVED" },
            { label: "Unsent", value: "UNSENT" },
            { label: "Sent", value: "SENT" },
            { label: "Viewed", value: "VIEWED" },
            { label: "Partial", value: "PARTIAL" },
            { label: "Paid", value: "PAID" },
            { label: "Unpaid", value: "UNPAID" },
            { label: "Overdue", value: "OVERDUE" },
            { label: "Overpaid", value: "OVERPAID" },
          ],
        },
        {
          name: "waveInvoiceId",
          type: "text",
          admin: {
            readOnly: true,
            description: "The Wave invoice id (opaque GraphQL ID).",
          },
        },
        {
          name: "waveInvoiceNumber",
          type: "text",
          admin: {
            readOnly: true,
            description:
              "The Wave invoice number (the GEM-Invoice-#### series Gemprint assigns).",
          },
        },
        {
          name: "waveInvoiceNumberClaim",
          type: "text",
          unique: true,
          admin: {
            readOnly: true,
            hidden: true,
            description:
              "Reservation marker holding the GEM-Invoice-#### number while an invoice creation is in flight; unique across orders so nearby orders never land on the same number.",
          },
        },
        {
          name: "waveInvoiceClaimedAt",
          type: "date",
          admin: {
            readOnly: true,
            description:
              "When the in-flight Wave invoice-number claim was stored (used to spot and release a stale claim).",
          },
        },
        {
          name: "waveInvoiceUrl",
          type: "text",
          access: {
            read: isAdminOrOperator,
          },
          admin: {
            readOnly: true,
            description:
              "Wave viewUrl — a bearer link; operators only, never logged.",
          },
        },
        {
          name: "wavePdfUrl",
          type: "text",
          access: {
            // The owning customer may read this so the account page can render
            // the PDF link; everyone else stays operator-only. A bearer link is
            // never returned for another client's order.
            read: isOwnClientOrderOrOperator,
          },
          admin: {
            readOnly: true,
            description:
              "Wave pdfUrl — a bearer link; readable by the owning customer and operators, never logged.",
          },
        },
        {
          name: "waveInvoicedAt",
          type: "date",
          admin: {
            readOnly: true,
            description: "When the Wave invoice was created.",
          },
        },
        {
          name: "wavePaymentId",
          type: "text",
          access: {
            read: isAdminOrOperator,
          },
          admin: {
            readOnly: true,
            description:
              "The Wave invoicePayment id, set when the order's payment was recorded on Wave.",
          },
        },
        {
          name: "wavePaymentAttemptedAmount",
          type: "number",
          admin: {
            readOnly: true,
            hidden: true,
            description:
              "The payment amount captured when the Wave payment intent was claimed, so a lost-response retry reconciles against the attempted amount.",
          },
        },
        {
          name: "wavePaymentClaimedAt",
          type: "date",
          admin: {
            readOnly: true,
            hidden: true,
            description:
              "When the in-flight Wave payment intent was stored; bounds how long a not-yet-visible payment keeps blocking concurrent callers.",
          },
        },
        {
          name: "wavePaymentRecordedAt",
          type: "date",
          access: {
            read: isAdminOrOperator,
          },
          admin: {
            readOnly: true,
            description:
              "When the order's payment was recorded on Wave (the idempotency guard).",
          },
        },
        {
          name: "waveStatusSyncedAt",
          type: "date",
          access: {
            read: isAdminOrOperator,
          },
          admin: {
            readOnly: true,
            description:
              "When the order's Wave invoice status was last synced (the sweep cursor).",
          },
        },
      ],
    },
  ],
};
