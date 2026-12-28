"use client";

import {
  Button,
  toast,
  useConfig,
  useDocumentInfo,
  useForm,
} from "@payloadcms/ui";
import type { EmailType } from "@/lib/emails/types";
import { useCallback, useEffect, useState } from "react";
import { OrderSidebarPanel } from "./sidebar-section";
import { ORDER_SIDEBAR_SECTION_GAP } from "./sidebar-section-style";
import {
  type EmailLogRow,
  emailTypeLabel,
  emailsEndpoint,
  formatSentAt,
  isManualConfirmationToSend,
  mergeEmailRows,
  type PanelEmailRow,
  resendButtonLabel,
  resendEndpoint,
  statusColor,
  statusLabel,
} from "./order-emails-panel-helpers";

/**
 * Operator-facing "Emails" panel on the order edit view (a sidebar `ui`
 * field). It loads the order's `email-log` rows from the guarded
 * `GET /api/orders/:id/emails` endpoint, shows all five customer email types
 * (status, recipient, sent time / error, attempts) and offers a Resend action
 * per type via `POST /api/orders/:id/emails/:type/resend`.
 *
 * The resend is explicit and bypasses the automatic at-most-once claim: it
 * re-sends the currently-relevant email (built from the order's current state)
 * to the order's current contact email. For manual orders the never-sent
 * order-confirmation row is labelled "Send order confirmation" (manual orders
 * never auto-send a confirmation). Buttons are disabled while a request is in
 * flight, and the list refreshes after every attempt.
 */

type PanelFormData = {
  channel?: string | null;
};

type EmailsResponse = {
  ok?: boolean;
  message?: string;
  emails?: EmailLogRow[];
};

type ResendResponse = {
  ok?: boolean;
  message?: string;
};

export function OrderEmailsPanel() {
  const { id } = useDocumentInfo();
  const { getData } = useForm();
  const { config } = useConfig();
  const apiRoute = config.routes.api ?? "/api";

  const data = (getData() ?? {}) as PanelFormData;
  const channel = typeof data.channel === "string" ? data.channel : null;

  const [rows, setRows] = useState<PanelEmailRow[]>(() => mergeEmailRows([]));
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<EmailType | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    try {
      const response = await fetch(emailsEndpoint(apiRoute, id), {
        method: "GET",
        credentials: "same-origin",
      });
      const body = (await response.json().catch(() => ({}))) as EmailsResponse;
      if (!response.ok) {
        const message = body.message ?? "Failed to load the email log";
        setError(message);
        return;
      }
      setRows(mergeEmailRows(Array.isArray(body.emails) ? body.emails : []));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load emails");
    } finally {
      setLoading(false);
    }
  }, [apiRoute, id]);

  useEffect(() => {
    load();
  }, [load]);

  const resend = useCallback(
    async (type: EmailType) => {
      if (!id || busy !== null) return;
      setBusy(type);
      setError(null);
      try {
        const response = await fetch(resendEndpoint(apiRoute, id, type), {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ type }),
        });
        const body = (await response
          .json()
          .catch(() => ({}))) as ResendResponse;
        if (!response.ok || body.ok === false) {
          const message = body.message ?? "Failed to send the email";
          setError(message);
          toast.error(message);
        } else {
          toast.success(body.message ?? "Email sent");
        }
        await load();
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Could not send the email";
        setError(message);
        toast.error(message);
      } finally {
        setBusy(null);
      }
    },
    [apiRoute, busy, id, load]
  );

  if (!id) {
    return (
      <div
        style={{
          fontSize: "13px",
          color: "var(--theme-elevation-400)",
          marginBottom: ORDER_SIDEBAR_SECTION_GAP,
        }}
      >
        Save the order to see its customer emails.
      </div>
    );
  }

  return (
    <OrderSidebarPanel>
      <div style={{ fontSize: "14px", lineHeight: 1.5 }}>
        <strong>Emails</strong>
        {loading ? " · loading…" : ""}
      </div>

      {error ? (
        <div
          style={{ color: "var(--theme-error-500, #dc2626)", fontSize: "13px" }}
        >
          {error}
        </div>
      ) : null}

      <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
        {rows.map((row) => {
          const primaryAction = isManualConfirmationToSend(
            row.type,
            row.status,
            channel
          );
          const sent = formatSentAt(row.sentAt);
          return (
            <div
              key={row.type}
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "4px",
                paddingBottom: "10px",
                borderBottom: "1px solid var(--theme-elevation-100, #f1f5f9)",
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "8px",
                }}
              >
                <span style={{ fontSize: "13px", fontWeight: 600 }}>
                  {emailTypeLabel(row.type)}
                </span>
                <span
                  style={{
                    fontSize: "11px",
                    fontWeight: 600,
                    textTransform: "uppercase",
                    letterSpacing: "0.04em",
                    color: statusColor(row.status),
                  }}
                >
                  {statusLabel(row.status)}
                </span>
              </div>

              <div
                style={{
                  fontSize: "12px",
                  lineHeight: 1.45,
                  color: "var(--theme-elevation-600, #475569)",
                }}
              >
                {row.recipient ? (
                  <span>{row.recipient}</span>
                ) : (
                  <span>No recipient on file</span>
                )}
                {sent ? ` · ${sent}` : ""}
                {row.attempts > 0
                  ? ` · ${row.attempts} attempt${row.attempts === 1 ? "" : "s"}`
                  : ""}
              </div>

              {row.error ? (
                <div
                  title={row.error}
                  style={{
                    fontSize: "12px",
                    lineHeight: 1.4,
                    color: "var(--theme-error-500, #dc2626)",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {row.error}
                </div>
              ) : null}

              <div style={{ paddingTop: "4px" }}>
                <Button
                  type="button"
                  buttonStyle={primaryAction ? "primary" : "secondary"}
                  size="small"
                  disabled={busy !== null}
                  onClick={() => {
                    resend(row.type);
                  }}
                >
                  {busy === row.type
                    ? "Sending…"
                    : resendButtonLabel(row.type, row.status, channel)}
                </Button>
              </div>
            </div>
          );
        })}
      </div>
    </OrderSidebarPanel>
  );
}
