import type { CollectionConfig } from "payload";
import { isAdminOrOperator } from "../payload/access";

/**
 * Customer order email audit + idempotency store.
 *
 * Every automatic order email is claimed here BEFORE it is sent: the unique
 * `key` (`order:<orderId>:<emailType>`) is the dedupe boundary, mirroring the
 * `payment-events` webhook claim. A duplicate insert means the email was
 * already claimed, so nothing is sent (at-most-once for automatic sends).
 *
 * `status` is `pending` while a send is in flight, then `sent` (with the
 * Resend message id in `providerId` and `sentAt`), `failed` (with a sanitized
 * `error`) or `skipped` (no recipient on file / order emails disabled /
 * missing Resend key). `error` never stores secrets, API keys or bearer URLs.
 *
 * Rows are written only by `src/lib/emails/` through the local API
 * (`overrideAccess: true`) and are operator-readable for the audit trail.
 * Operators cannot create, hand-edit or delete rows in the admin: the
 * operator "Emails" panel on the order view resends through the guarded
 * `POST /api/orders/:id/emails/:type/resend` endpoint, which reuses the
 * existing row (same unique key) and increments `attempts`.
 */
export const EmailLog: CollectionConfig = {
  slug: "email-log",
  labels: {
    singular: "Email Log",
    plural: "Email Log",
  },
  admin: {
    group: "Orders",
    useAsTitle: "key",
    defaultColumns: [
      "type",
      "status",
      "recipient",
      "order",
      "sentAt",
      "attempts",
      "updatedAt",
    ],
    // List search across the idempotency key and the addressed recipient.
    listSearchableFields: ["key", "recipient"],
    description:
      "Customer order emails: one row per order + email type. The unique key is the idempotency boundary (claimed before sending). Read-only here; resend from the order's Emails panel.",
  },
  defaultSort: "-createdAt",
  access: {
    // Operators can read the audit trail; rows are written only by the email
    // library / guarded resend endpoint through the local API (overrideAccess).
    read: isAdminOrOperator,
    create: () => false,
    update: () => false,
    delete: () => false,
  },
  fields: [
    {
      name: "key",
      type: "text",
      required: true,
      unique: true,
      admin: {
        description:
          "Idempotency key: order:<orderId>:<emailType> (e.g. order:1530:payment-receipt).",
      },
    },
    {
      name: "order",
      type: "relationship",
      relationTo: "orders",
      index: true,
    },
    {
      name: "type",
      type: "select",
      required: true,
      options: [
        { label: "Order confirmation", value: "order-confirmation" },
        { label: "Payment receipt", value: "payment-receipt" },
        { label: "Invoice ready", value: "invoice-ready" },
        { label: "Shipped / tracking", value: "shipped-tracking" },
        { label: "Order cancelled", value: "order-cancelled" },
      ],
    },
    {
      name: "recipient",
      type: "text",
      admin: {
        description: "The resolved address that was actually used.",
      },
    },
    {
      name: "subject",
      type: "text",
    },
    {
      name: "status",
      type: "select",
      required: true,
      defaultValue: "pending",
      options: [
        { label: "Pending", value: "pending" },
        { label: "Sent", value: "sent" },
        { label: "Failed", value: "failed" },
        { label: "Skipped", value: "skipped" },
      ],
    },
    {
      name: "providerId",
      type: "text",
      admin: {
        description: "The Resend message id (when sent).",
      },
    },
    {
      name: "error",
      type: "textarea",
      admin: {
        description:
          "Last failure/skip reason. Sanitized — never contains API keys or bearer URLs.",
      },
    },
    {
      name: "attempts",
      type: "number",
      defaultValue: 0,
    },
    {
      name: "sentAt",
      type: "date",
    },
  ],
};
