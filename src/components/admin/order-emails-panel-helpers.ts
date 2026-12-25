import {
  EMAIL_TYPE_LABELS,
  type EmailLogStatus,
  type EmailType,
} from "@/lib/emails/types";

/**
 * Pure helpers for the order "Emails" admin panel
 * (`order-emails-panel.tsx`). Kept separate so the display/merge logic can be
 * unit-tested without rendering the Payload UI.
 */

export type OrderEmailTypeConfig = {
  type: EmailType;
  label: string;
  hint: string;
};

/** All five customer order email types, in the panel's display order. */
export const ORDER_EMAIL_TYPES: OrderEmailTypeConfig[] = [
  {
    type: "order-confirmation",
    label: EMAIL_TYPE_LABELS["order-confirmation"],
    hint: "Manual orders never auto-send this.",
  },
  {
    type: "payment-receipt",
    label: EMAIL_TYPE_LABELS["payment-receipt"],
    hint: "Sent when the order becomes paid.",
  },
  {
    type: "invoice-ready",
    label: EMAIL_TYPE_LABELS["invoice-ready"],
    hint: "Sent when the Wave invoice is created.",
  },
  {
    type: "shipped-tracking",
    label: EMAIL_TYPE_LABELS["shipped-tracking"],
    hint: "Sent when the job moves to shipped.",
  },
  {
    type: "order-cancelled",
    label: EMAIL_TYPE_LABELS["order-cancelled"],
    hint: "Sent when the job moves to cancelled.",
  },
];

export function emailTypeLabel(type: EmailType): string {
  const found = ORDER_EMAIL_TYPES.find((entry) => entry.type === type);
  return found?.label ?? type;
}

export type PanelEmailStatus = EmailLogStatus | "never";

export type EmailLogRow = {
  id?: number | string | null;
  type?: string | null;
  status?: string | null;
  recipient?: string | null;
  subject?: string | null;
  sentAt?: string | null;
  attempts?: number | null;
  error?: string | null;
  updatedAt?: string | null;
};

export type PanelEmailRow = {
  id?: number | string | null;
  type: EmailType;
  status: PanelEmailStatus;
  recipient: string | null;
  subject: string | null;
  sentAt: string | null;
  attempts: number;
  error: string | null;
  updatedAt: string | null;
};

function knownStatus(value: unknown): PanelEmailStatus {
  if (
    value === "pending" ||
    value === "sent" ||
    value === "failed" ||
    value === "skipped"
  ) {
    return value;
  }
  return "never";
}

/**
 * Merge the `email-log` rows returned by `GET /api/orders/:id/emails` into
 * one row per email type (in catalogue order). Types without a log row are
 * shown as `never`.
 */
export function mergeEmailRows(rows: EmailLogRow[]): PanelEmailRow[] {
  const byType = new Map<string, EmailLogRow>();
  for (const row of rows ?? []) {
    if (row && typeof row.type === "string" && !byType.has(row.type)) {
      byType.set(row.type, row);
    }
  }

  return ORDER_EMAIL_TYPES.map(({ type }) => {
    const row = byType.get(type);
    if (!row) {
      return {
        type,
        status: "never",
        recipient: null,
        subject: null,
        sentAt: null,
        attempts: 0,
        error: null,
        updatedAt: null,
      };
    }
    return {
      id: row.id ?? null,
      type,
      status: knownStatus(row.status),
      recipient: row.recipient ?? null,
      subject: row.subject ?? null,
      sentAt: row.sentAt ?? null,
      attempts: typeof row.attempts === "number" ? row.attempts : 0,
      error: row.error ?? null,
      updatedAt: row.updatedAt ?? null,
    };
  });
}

export function emailsEndpoint(apiRoute: string, id: number | string): string {
  return `${apiRoute}/orders/${id}/emails`;
}

export function resendEndpoint(
  apiRoute: string,
  id: number | string,
  type: EmailType
): string {
  return `${apiRoute}/orders/${id}/emails/${type}/resend`;
}

/** A manual order's first order-confirmation is an explicit "send". */
export function isManualConfirmationToSend(
  type: EmailType,
  status: PanelEmailStatus,
  channel: string | null | undefined
): boolean {
  return (
    type === "order-confirmation" && channel === "manual" && status === "never"
  );
}

export function resendButtonLabel(
  type: EmailType,
  status: PanelEmailStatus,
  channel: string | null | undefined
): string {
  if (isManualConfirmationToSend(type, status, channel)) {
    return "Send order confirmation";
  }
  if (status === "never") return "Send email";
  return "Resend";
}

export function statusLabel(status: PanelEmailStatus): string {
  switch (status) {
    case "sent":
      return "Sent";
    case "failed":
      return "Failed";
    case "skipped":
      return "Skipped";
    case "pending":
      return "Pending";
    default:
      return "Never sent";
  }
}

export function statusColor(status: PanelEmailStatus): string {
  switch (status) {
    case "sent":
      return "var(--theme-success-500, #15803d)";
    case "failed":
      return "var(--theme-error-500, #dc2626)";
    case "skipped":
      return "var(--theme-warning-500, #b45309)";
    case "pending":
      return "var(--theme-elevation-600, #475569)";
    default:
      return "var(--theme-elevation-400, #94a3b8)";
  }
}

/** Short operator-friendly timestamp (`2026-12-24 15:48 UTC`), or "". */
export function formatSentAt(value: string | null | undefined): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const iso = date.toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}
