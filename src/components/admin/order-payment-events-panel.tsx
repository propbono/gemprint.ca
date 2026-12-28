"use client";

import { useConfig, useDocumentInfo } from "@payloadcms/ui";
import { useCallback, useEffect, useState } from "react";
import { OrderSidebarPanel } from "./sidebar-section";
import { ORDER_SIDEBAR_SECTION_GAP } from "./sidebar-section-style";
import {
  failureTypeLabel,
  formatAttemptAmount,
  formatReceivedAt,
  providerLabel,
  type PaymentEventRow,
} from "@/payload/order-payment-events-helpers";

/**
 * Operator-facing "Payment attempts" panel on the order edit view (a sidebar
 * `ui` field). It loads the order's failed/expired Stripe attempts and
 * PayPal pending/denied/failed capture attempts from the guarded
 * `GET /api/orders/:id/payment-events` endpoint and lists each attempt (what
 * happened, when, the attempted amount, the provider reference and the
 * provider event id) so an operator can audit an abandoned or declined
 * payment without touching the order's `paymentStatus` (which stays `pending`
 * so the customer can retry from the order page).
 */

type AttemptsResponse = {
  ok?: boolean;
  message?: string;
  attempts?: PaymentEventRow[];
};

function AttemptMeta({ attempt }: { attempt: PaymentEventRow }) {
  const parts = [
    providerLabel(attempt.provider),
    formatReceivedAt(attempt.receivedAt),
    formatAttemptAmount(attempt),
  ].filter((part) => part !== "");
  return (
    <div
      style={{
        fontSize: "12px",
        lineHeight: 1.45,
        color: "var(--theme-elevation-600, #475569)",
      }}
    >
      {parts.join(" · ")}
    </div>
  );
}

function AttemptReference({ attempt }: { attempt: PaymentEventRow }) {
  if (!attempt.reference) return null;
  return (
    <div
      title={attempt.reference}
      style={{
        fontSize: "11px",
        color: "var(--theme-elevation-500, #64748b)",
        overflow: "hidden",
        textOverflow: "ellipsis",
        whiteSpace: "nowrap",
      }}
    >
      ref {attempt.reference}
    </div>
  );
}

function AttemptEventId({ eventId }: { eventId: string }) {
  return (
    <div
      title={eventId}
      style={{
        fontSize: "11px",
        color: "var(--theme-elevation-400, #94a3b8)",
        overflow: "hidden",
        textOverflow: "ellipsis",
        whiteSpace: "nowrap",
      }}
    >
      {eventId}
    </div>
  );
}

function AttemptRow({ attempt }: { attempt: PaymentEventRow }) {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "4px",
        paddingBottom: "10px",
        borderBottom: "1px solid var(--theme-elevation-100, #f1f5f9)",
      }}
    >
      <span style={{ fontSize: "13px", fontWeight: 600 }}>
        {failureTypeLabel(attempt.type, attempt.outcome)}
      </span>
      <AttemptMeta attempt={attempt} />
      <AttemptReference attempt={attempt} />
      {attempt.eventId ? <AttemptEventId eventId={attempt.eventId} /> : null}
    </div>
  );
}

function AttemptsBody({
  attempts,
  loading,
  error,
}: {
  attempts: PaymentEventRow[];
  loading: boolean;
  error: string | null;
}) {
  return (
    <>
      {error ? (
        <div
          style={{ color: "var(--theme-error-500, #dc2626)", fontSize: "13px" }}
        >
          {error}
        </div>
      ) : null}

      {!loading && attempts.length === 0 && !error ? (
        <div
          style={{
            fontSize: "13px",
            lineHeight: 1.5,
            color: "var(--theme-elevation-500, #64748b)",
          }}
        >
          No failed or expired payment attempts on record.
        </div>
      ) : null}

      <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
        {attempts.map((attempt) => (
          <AttemptRow key={attempt.id} attempt={attempt} />
        ))}
      </div>
    </>
  );
}

export function OrderPaymentEventsPanel() {
  const { id } = useDocumentInfo();
  const { config } = useConfig();
  const apiRoute = config.routes.api ?? "/api";

  const [attempts, setAttempts] = useState<PaymentEventRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    try {
      const response = await fetch(`${apiRoute}/orders/${id}/payment-events`, {
        method: "GET",
        credentials: "same-origin",
      });
      const body = (await response
        .json()
        .catch(() => ({}))) as AttemptsResponse;
      if (!response.ok) {
        setError(body.message ?? "Failed to load payment attempts");
        return;
      }
      setAttempts(Array.isArray(body.attempts) ? body.attempts : []);
      setError(null);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load payment attempts"
      );
    } finally {
      setLoading(false);
    }
  }, [apiRoute, id]);

  useEffect(() => {
    load();
  }, [load]);

  if (!id) {
    return (
      <div
        style={{
          fontSize: "13px",
          color: "var(--theme-elevation-400)",
          marginBottom: ORDER_SIDEBAR_SECTION_GAP,
        }}
      >
        Save the order to see its payment attempts.
      </div>
    );
  }

  return (
    <OrderSidebarPanel>
      <div style={{ fontSize: "14px", lineHeight: 1.5 }}>
        <strong>Payment attempts</strong>
        {loading ? " · loading…" : ""}
      </div>

      <AttemptsBody attempts={attempts} loading={loading} error={error} />
    </OrderSidebarPanel>
  );
}
