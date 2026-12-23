"use client";

import {
  Button,
  toast,
  useConfig,
  useDocumentInfo,
  useForm,
} from "@payloadcms/ui";
import {
  legalJobStatusActions,
  type JobStatus,
} from "@/payload/order-status-transition";
import { useCallback, useState } from "react";

/**
 * Operator-facing job-status actions on the order edit view. It offers only
 * the moves `enforceJobStatusLifecycle` accepts for the current `jobStatus`
 * (computed from the same pure rules in `order-status-transition.ts`), plus a
 * "Confirm payment received" button for a pending Interac order. Each action
 * posts to the guarded `POST /api/orders/:id/status` endpoint, which performs a
 * normal Payload update so the lifecycle and payment-confirm hooks stay the
 * single source of truth — a refusal is shown verbatim from the hook.
 */

type OrderStatusData = {
  jobStatus?: JobStatus | null;
  statusBeforeHold?: string | null;
  paymentProvider?: string | null;
  paymentStatus?: string | null;
  operatorPaymentConfirmed?: boolean | null;
};

type EndpointResponse = {
  ok?: boolean;
  message?: string;
};

async function runStatusAction(
  apiRoute: string,
  id: number | string | undefined,
  body: { jobStatus?: JobStatus; confirmPayment?: boolean },
  busyKey: string,
  setBusy: (value: string | null) => void,
  setError: (value: string | null) => void
): Promise<void> {
  if (!id) return;
  setBusy(busyKey);
  setError(null);
  try {
    const response = await fetch(`${apiRoute}/orders/${id}/status`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const payload = (await response
      .json()
      .catch(() => ({}))) as EndpointResponse;
    if (!response.ok) {
      const message = payload.message ?? "Action failed";
      setError(message);
      toast.error(message);
      return;
    }
    toast.success(payload.message ?? "Done");
    // Reload so the operator sees the updated status / payment fields and the
    // buttons recompute for the new state.
    window.location.reload();
  } catch (error) {
    const message = error instanceof Error ? error.message : "Request failed";
    setError(message);
    toast.error(message);
  } finally {
    setBusy(null);
  }
}

export function OrderStatusPanel() {
  const { id } = useDocumentInfo();
  const { getData } = useForm();
  const { config } = useConfig();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const data = (getData() ?? {}) as OrderStatusData;
  const apiRoute = config.routes.api ?? "/api";

  const actions = legalJobStatusActions(data.jobStatus, data.statusBeforeHold);

  const showConfirmPayment =
    data.paymentProvider === "interac" &&
    data.paymentStatus === "pending" &&
    data.operatorPaymentConfirmed !== true;

  const post = useCallback(
    async (body: { jobStatus?: JobStatus; confirmPayment?: boolean }) => {
      await runStatusAction(
        apiRoute,
        id,
        body,
        body.confirmPayment ? "confirmPayment" : `status-${body.jobStatus}`,
        setBusy,
        setError
      );
    },
    [apiRoute, id]
  );

  if (!id) {
    return (
      <div style={{ fontSize: "13px", color: "var(--theme-elevation-400)" }}>
        Save the order to work its job status.
      </div>
    );
  }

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
        <strong>Job status</strong>
        {data.jobStatus ? ` · ${data.jobStatus.replace(/_/g, " ")}` : ""}
        {data.jobStatus === "on_hold" && data.statusBeforeHold
          ? ` (held from ${data.statusBeforeHold.replace(/_/g, " ")})`
          : ""}
      </div>

      {error ? (
        <div
          style={{ color: "var(--theme-error-500, #dc2626)", fontSize: "13px" }}
        >
          {error}
        </div>
      ) : null}

      <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
        {actions.map((action) => (
          <Button
            key={`${action.kind}-${action.target}`}
            type="button"
            buttonStyle={action.kind === "forward" ? "primary" : "secondary"}
            size="small"
            disabled={busy !== null}
            onClick={() => {
              post({ jobStatus: action.target });
            }}
          >
            {busy === `status-${action.target}` ? "Saving…" : action.label}
          </Button>
        ))}
      </div>

      {showConfirmPayment ? (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "8px",
            paddingTop: "8px",
            borderTop: "1px solid var(--theme-elevation-150, #e2e8f0)",
          }}
        >
          <div style={{ fontSize: "13px", lineHeight: 1.5 }}>
            Interac e-Transfer received? Confirm it to mark this order paid (and
            mirror the payment onto its Wave invoice, if it has one).
          </div>
          <Button
            type="button"
            buttonStyle="primary"
            size="small"
            disabled={busy !== null}
            onClick={() => {
              post({ confirmPayment: true });
            }}
          >
            {busy === "confirmPayment"
              ? "Confirming…"
              : "Confirm payment received"}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
