import type { CollectionConfig } from "payload";
import { isAdminOrOperator } from "../payload/access";

/**
 * Persisted webhook dedupe + audit store.
 *
 * Every automatic payment rail verifies its webhook signature, reduces the
 * event to a `NormalizedPaymentEvent`, and then claims the event row here
 * BEFORE applying the paid outcome. The composite unique index on
 * `(provider, eventId)` is the dedupe boundary: the first delivery inserts the
 * row; a replay hits the unique constraint and is resolved from its persisted
 * `status` (`applied` → already-seen no-op, `claimed` → re-attempt the apply,
 * `recorded` → terminal non-paid attempt, never applied).
 *
 * Every row stores the audit columns (`outcome`, `reference`, `gross`,
 * `currency`) so non-paid attempts (e.g. PayPal pending/denied captures) stay
 * visible to operators without mutating the order.
 *
 * Rows are written only through `recordPaymentEvent` (`payment-events.ts`) via
 * the local API (`overrideAccess: true`) — there is no public create endpoint —
 * and are operator-readable for the audit trail.
 */
export const PaymentEvents: CollectionConfig = {
  slug: "payment-events",
  labels: {
    singular: "Payment Event",
    plural: "Payment Events",
  },
  admin: {
    group: "Orders",
    useAsTitle: "eventId",
    defaultColumns: [
      "provider",
      "eventId",
      "type",
      "outcome",
      "reference",
      "status",
      "orderId",
      "receivedAt",
    ],
  },
  access: {
    read: isAdminOrOperator,
    create: () => false,
    update: () => false,
    delete: () => false,
  },
  indexes: [
    {
      unique: true,
      fields: ["provider", "eventId"],
    },
  ],
  fields: [
    {
      name: "provider",
      type: "text",
      required: true,
      admin: {
        description: "The provider id, e.g. stripe.",
      },
    },
    {
      name: "eventId",
      type: "text",
      required: true,
      admin: {
        description: "The provider's own event id.",
      },
    },
    {
      name: "type",
      type: "text",
      admin: {
        description: "The raw provider event type (or the normalized outcome).",
      },
    },
    {
      name: "orderId",
      type: "text",
      index: true,
      admin: {
        description: "The Gemprint order id, when the provider carried one.",
      },
    },
    {
      name: "reference",
      type: "text",
      admin: {
        description:
          "The provider's payment reference (e.g. PayPal capture id), when present.",
      },
    },
    {
      name: "gross",
      type: "number",
      admin: {
        description:
          "The provider-reported gross amount for the attempt, when present.",
      },
    },
    {
      name: "currency",
      type: "text",
      admin: {
        description:
          "The provider-reported currency (lowercased), when present.",
      },
    },
    {
      name: "outcome",
      type: "text",
      admin: {
        description:
          "The normalized outcome (paid, failed, ignored, refunded).",
      },
    },
    {
      name: "receivedAt",
      type: "date",
      required: true,
      index: true,
      admin: {
        description: "When the webhook was received.",
      },
    },
    {
      name: "status",
      type: "select",
      required: true,
      defaultValue: "claimed",
      options: [
        { label: "Claimed", value: "claimed" },
        { label: "Applied", value: "applied" },
        { label: "Recorded", value: "recorded" },
      ],
      admin: {
        description:
          "Claimed while the outcome is being applied; applied once the order mutation commits; recorded for a terminal non-paid outcome.",
      },
    },
  ],
};
