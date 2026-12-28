"use client";

import {
  Button,
  toast,
  useConfig,
  useDocumentInfo,
  useForm,
} from "@payloadcms/ui";
import { useCallback, useState } from "react";
import { INVOICE_CLAIM_SENTINEL } from "@/lib/wave/sentinels";

/**
 * Operator-facing Wave invoicing actions, rendered as a `ui` field in the
 * order edit view. It calls the collection's authenticated endpoints
 * (`POST /api/orders/:id/wave-invoice`, `/wave-payment`, and `/wave-status`),
 * which are guarded by `isAdminOrOperator`, and reloads the document after a
 * success so the synced Wave fields (id / number / pdf link / status) refresh.
 */

type WavePanelData = {
  waveInvoiceId?: string | null;
  waveInvoiceNumber?: string | null;
  waveInvoiceClaimedAt?: string | null;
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

type WaveAction = "invoice" | "payment" | "status" | "release-claim";

type WaveBusy = WaveAction | null;

async function runWaveAction(
  apiRoute: string,
  id: number | string | undefined,
  action: WaveAction,
  setBusy: (value: WaveBusy) => void,
  setError: (value: string | null) => void
): Promise<void> {
  if (!id) return;
  setBusy(action);
  setError(null);
  try {
    const response = await fetch(`${apiRoute}/orders/${id}/wave-${action}`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body:
        action === "release-claim"
          ? JSON.stringify({ confirm: true })
          : undefined,
    });
    const body = (await response.json().catch(() => ({}))) as EndpointResponse;
    if (!response.ok) {
      const fallback =
        action === "status"
          ? "Failed to refresh the Wave invoice status"
          : action === "release-claim"
            ? "Failed to release the Wave invoice claim"
            : `Failed to ${action} on Wave`;
      const message = body.message ?? fallback;
      setError(message);
      toast.error(message);
      return;
    }
    toast.success(body.message ?? "Done");
    // Reload so the operator sees the synced Wave fields immediately.
    window.location.reload();
  } catch (error) {
    const message = error instanceof Error ? error.message : "Request failed";
    setError(message);
    toast.error(message);
  } finally {
    setBusy(null);
  }
}

function hasRecordedPayment(data: WavePanelData): boolean {
  return Boolean(data.wavePaymentRecordedAt || data.wavePaymentId);
}

function hasWaveInvoice(data: WavePanelData): boolean {
  return (
    Boolean(data.waveInvoiceId) && data.waveInvoiceId !== INVOICE_CLAIM_SENTINEL
  );
}

function WaveStatusText({ data }: { data: WavePanelData }) {
  if (data.waveInvoiceId === INVOICE_CLAIM_SENTINEL) {
    return (
      <>
        Wave invoice claim pending
        {data.waveInvoiceNumber ? ` for ${data.waveInvoiceNumber}` : ""}
        {data.waveInvoiceClaimedAt
          ? ` (since ${data.waveInvoiceClaimedAt})`
          : ""}
        {
          " — retry Create Wave invoice in a few minutes, or release the claim only if the invoice was never created."
        }
      </>
    );
  }
  if (!hasWaveInvoice(data)) {
    return <>No Wave invoice yet.</>;
  }
  return (
    <>
      <strong>
        {data.waveInvoiceNumber ?? "Wave invoice"}{" "}
        {data.invoiceStatus ? `· ${data.invoiceStatus}` : ""}
      </strong>
      {hasRecordedPayment(data) ? " · payment recorded" : ""}
    </>
  );
}

function WavePdfLink({ href }: { href: string }) {
  return (
    <a
      href={href}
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
  );
}

function paymentButtonLabel(busy: WaveBusy, hasRecorded: boolean): string {
  if (busy === "payment") return "Recording…";
  if (hasRecorded) return "Record payment on Wave (retry)";
  return "Record payment on Wave";
}

function WaveActions({
  data,
  busy,
  canRun,
  onAction,
}: {
  data: WavePanelData;
  busy: WaveBusy;
  canRun: boolean;
  onAction: (action: WaveAction) => void;
}) {
  if (!hasWaveInvoice(data)) {
    const claimed = data.waveInvoiceId === INVOICE_CLAIM_SENTINEL;
    return (
      <>
        <Button
          type="button"
          buttonStyle="primary"
          size="small"
          disabled={busy !== null || !canRun}
          onClick={() => {
            onAction("invoice");
          }}
        >
          {busy === "invoice" ? "Creating…" : "Create Wave invoice"}
        </Button>
        {claimed ? (
          <Button
            type="button"
            buttonStyle="secondary"
            size="small"
            disabled={busy !== null || !canRun}
            onClick={() => {
              onAction("release-claim");
            }}
          >
            {busy === "release-claim"
              ? "Releasing…"
              : "Release Wave invoice claim"}
          </Button>
        ) : null}
      </>
    );
  }

  const isPaid = data.paymentStatus === "paid";
  const recorded = hasRecordedPayment(data);

  return (
    <>
      {data.wavePdfUrl ? <WavePdfLink href={data.wavePdfUrl} /> : null}
      <Button
        type="button"
        buttonStyle="secondary"
        size="small"
        disabled={busy !== null}
        onClick={() => {
          onAction("status");
        }}
      >
        {busy === "status" ? "Refreshing…" : "Refresh status"}
      </Button>
      {isPaid ? (
        <Button
          type="button"
          buttonStyle={recorded ? "secondary" : "primary"}
          size="small"
          disabled={busy !== null}
          onClick={() => {
            onAction("payment");
          }}
        >
          {paymentButtonLabel(busy, recorded)}
        </Button>
      ) : null}
    </>
  );
}

export function WaveInvoicePanel() {
  const { id } = useDocumentInfo();
  const { getData } = useForm();
  const { config } = useConfig();
  const [busy, setBusy] = useState<WaveBusy>(null);
  const [error, setError] = useState<string | null>(null);

  const data = (getData() ?? {}) as WavePanelData;
  const apiRoute = config.routes.api ?? "/api";

  const post = useCallback(
    async (action: WaveAction) => {
      if (
        action === "release-claim" &&
        !window.confirm(
          "Release the pending Wave invoice claim? This only clears the claim when Wave has no invoice with the stored number; if the invoice exists it is adopted instead."
        )
      ) {
        return;
      }
      await runWaveAction(apiRoute, id, action, setBusy, setError);
    },
    [apiRoute, id]
  );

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
        <WaveStatusText data={data} />
      </div>

      {error ? (
        <div
          style={{ color: "var(--theme-error-500, #dc2626)", fontSize: "13px" }}
        >
          {error}
        </div>
      ) : null}

      <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
        <WaveActions
          data={data}
          busy={busy}
          canRun={Boolean(id)}
          onAction={post}
        />
      </div>
    </div>
  );
}
