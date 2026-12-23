"use client";

import {
  Button,
  toast,
  useConfig,
  useDocumentInfo,
  useForm,
} from "@payloadcms/ui";
import { useCallback, useState } from "react";

/**
 * Operator-facing Wave invoicing actions, rendered as a `ui` field in the
 * order edit view. It calls the collection's authenticated endpoints
 * (`POST /api/orders/:id/wave-invoice` and `/wave-payment`), which are guarded
 * by `isAdminOrOperator`, and reloads the document after a success so the
 * synced Wave fields (id / number / pdf link / status) refresh.
 */

type WavePanelData = {
  waveInvoiceId?: string | null;
  waveInvoiceNumber?: string | null;
  invoiceStatus?: string | null;
  wavePdfUrl?: string | null;
  paymentStatus?: string | null;
  wavePaymentRecordedAt?: string | null;
  wavePaymentId?: string | null;
};

type EndpointResponse = {
  ok?: boolean;
  message?: string;
};

export function WaveInvoicePanel() {
  const { id } = useDocumentInfo();
  const { getData } = useForm();
  const { config } = useConfig();
  const [busy, setBusy] = useState<"invoice" | "payment" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const data = (getData() ?? {}) as WavePanelData;
  const apiRoute = config.routes.api ?? "/api";

  const post = useCallback(
    async (action: "invoice" | "payment") => {
      if (!id) return;
      setBusy(action);
      setError(null);
      try {
        const response = await fetch(
          `${apiRoute}/orders/${id}/wave-${action}`,
          {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json" },
          }
        );
        const body = (await response
          .json()
          .catch(() => ({}))) as EndpointResponse;
        if (!response.ok) {
          const message = body.message ?? `Failed to ${action} on Wave`;
          setError(message);
          toast.error(message);
          return;
        }
        toast.success(body.message ?? "Done");
        // Reload so the operator sees the synced Wave fields immediately.
        window.location.reload();
      } catch (e) {
        const message = e instanceof Error ? e.message : "Request failed";
        setError(message);
        toast.error(message);
      } finally {
        setBusy(null);
      }
    },
    [apiRoute, id]
  );

  const hasInvoice = Boolean(data.waveInvoiceId);
  const hasRecordedPayment = Boolean(
    data.wavePaymentRecordedAt || data.wavePaymentId
  );
  const isPaid = data.paymentStatus === "paid";

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "12px",
        padding: "16px",
        border: "1px solid var(--theme-elevation-150, #e2e8f0)",
        borderRadius: "8px",
      }}
    >
      <div style={{ fontSize: "14px", lineHeight: 1.5 }}>
        {hasInvoice ? (
          <>
            <strong>
              {data.waveInvoiceNumber ?? "Wave invoice"}{" "}
              {data.invoiceStatus ? `· ${data.invoiceStatus}` : ""}
            </strong>
            {hasRecordedPayment ? " · payment recorded" : ""}
          </>
        ) : (
          <>No Wave invoice yet.</>
        )}
      </div>

      {error ? (
        <div
          style={{ color: "var(--theme-error-500, #dc2626)", fontSize: "13px" }}
        >
          {error}
        </div>
      ) : null}

      <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
        {!hasInvoice ? (
          <Button
            type="button"
            buttonStyle="primary"
            size="small"
            disabled={busy !== null || !id}
            onClick={() => {
              post("invoice");
            }}
          >
            {busy === "invoice" ? "Creating…" : "Create Wave invoice"}
          </Button>
        ) : (
          <>
            {data.wavePdfUrl ? (
              <a
                href={data.wavePdfUrl}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  padding: "6px 12px",
                  fontSize: "13px",
                  fontWeight: 500,
                  borderRadius: "4px",
                  border: "1px solid var(--theme-elevation-250, #cbd5e1)",
                  color: "var(--theme-elevation-800, #1e293b)",
                  textDecoration: "none",
                }}
              >
                Download invoice (PDF)
              </a>
            ) : null}
            {isPaid ? (
              <Button
                type="button"
                buttonStyle={hasRecordedPayment ? "secondary" : "primary"}
                size="small"
                disabled={busy !== null}
                onClick={() => {
                  post("payment");
                }}
              >
                {busy === "payment"
                  ? "Recording…"
                  : hasRecordedPayment
                    ? "Record payment on Wave (retry)"
                    : "Record payment on Wave"}
              </Button>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
