"use client";

import { useConfig, useDocumentInfo } from "@payloadcms/ui";
import { useCallback, useEffect, useState } from "react";
import {
  type PaymentEventRow,
  formatAttemptAmount,
  formatReceivedAt,
  latestPaypalFailureEvent,
  paymentEventsEndpoint,
  paypalFailureTypeLabel,
} from "./order-payment-events-panel-helpers";

/**
 * Operator-facing payment-event visibility on the order Payment view (a `ui`
 * field inside the Payment collapsible). It loads the order's `payment-events`
 * rows from the guarded `GET /api/orders/:id/payment-events` endpoint and
 * surfaces the latest PayPal `PAYMENT.CAPTURE.PENDING`, `PAYMENT.CAPTURE.DENIED`
 * or normalized-`failed` capture attempt so a failed or still-pending PayPal
 * capture is never a silent no-op.
 * Read-only: it never mutates the order or the events.
 */

type PaymentEventsResponse = {
  ok?: boolean;
  message?: string;
  events?: PaymentEventRow[];
};

type LoadedPaymentEvents = {
  latest: PaymentEventRow | null;
  error: string | null;
};

async function loadPaymentEvents(
  apiRoute: string,
  id: number | string
): Promise<LoadedPaymentEvents> {
  try {
    const response = await fetch(paymentEventsEndpoint(apiRoute, id), {
      method: "GET",
      credentials: "same-origin",
    });
    const body = (await response
      .json()
      .catch(() => ({}))) as PaymentEventsResponse;
    if (!response.ok) {
      return {
        latest: null,
        error: body.message ?? "Failed to load payment events",
      };
    }
    return {
      latest: latestPaypalFailureEvent(
        Array.isArray(body.events) ? body.events : []
      ),
      error: null,
    };
  } catch (err) {
    return {
      latest: null,
      error:
        err instanceof Error ? err.message : "Failed to load payment events",
    };
  }
}

function usePaymentEvents(
  apiRoute: string,
  id: number | string | undefined
): { latest: PaymentEventRow | null; loading: boolean; error: string | null } {
  const [latest, setLatest] = useState<PaymentEventRow | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    const result = await loadPaymentEvents(apiRoute, id);
    setLatest(result.latest);
    setError(result.error);
    setLoading(false);
  }, [apiRoute, id]);

  useEffect(() => {
    load();
  }, [load]);

  return { latest, loading, error };
}

function PaymentEventsBody({
  loading,
  error,
  latest,
}: {
  loading: boolean;
  error: string | null;
  latest: PaymentEventRow | null;
}) {
  if (loading) {
    return (
      <div style={{ color: "var(--theme-elevation-400)" }}>
        Loading payment events…
      </div>
    );
  }
  if (error) {
    return (
      <div style={{ color: "var(--theme-error-500, #dc2626)" }}>{error}</div>
    );
  }
  if (!latest) {
    return (
      <div style={{ color: "var(--theme-elevation-400)" }}>
        No pending or denied PayPal attempts.
      </div>
    );
  }

  const amount = formatAttemptAmount(latest);
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "2px",
        padding: "10px 12px",
        border: "1px solid var(--theme-elevation-150, #e2e8f0)",
        borderRadius: "6px",
      }}
    >
      <span style={{ fontWeight: 600 }}>
        Latest PayPal attempt:{" "}
        {paypalFailureTypeLabel(latest.type, latest.outcome)}
      </span>
      <span style={{ color: "var(--theme-elevation-600, #475569)" }}>
        {formatReceivedAt(latest.receivedAt) || "received"}
        {amount ? ` · ${amount}` : ""}
        {latest.reference ? ` · ref ${latest.reference}` : ""}
        {latest.eventId ? ` · ${latest.eventId}` : ""}
      </span>
    </div>
  );
}

export function OrderPaymentEventsPanel() {
  const { id } = useDocumentInfo();
  const { config } = useConfig();
  const apiRoute = config.routes.api ?? "/api";
  const { latest, loading, error } = usePaymentEvents(apiRoute, id);

  if (!id) {
    return (
      <div style={{ fontSize: "13px", color: "var(--theme-elevation-400)" }}>
        Save the order to see its payment events.
      </div>
    );
  }

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "8px",
        fontSize: "13px",
        lineHeight: 1.5,
      }}
    >
      <PaymentEventsBody loading={loading} error={error} latest={latest} />
    </div>
  );
}
