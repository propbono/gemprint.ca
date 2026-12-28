"use client";

import { useConfig, useDocumentInfo } from "@payloadcms/ui";
import { useCallback, useEffect, useState } from "react";
import {
  failureTypeLabel,
  formatReceivedAt,
  type PaymentEventRow,
} from "@/payload/order-payment-events-helpers";

/**
 * Operator-facing "Payment attempts" panel on the order edit view (a sidebar
 * `ui` field). It loads the order's failed/expired Stripe attempts from the
 * guarded `GET /api/orders/:id/payment-events` endpoint and lists each attempt
 * (what happened, when, and the provider event id) so an operator can audit an
 * abandoned or declined card without touching the order's `paymentStatus`
 * (which stays `pending` so the customer can retry from the order page).
 */

type AttemptsResponse = {
  ok?: boolean;
  message?: string;
  attempts?: PaymentEventRow[];
};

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
        const message = body.message ?? "Failed to load payment attempts";
        setError(message);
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
      <div style={{ fontSize: "13px", color: "var(--theme-elevation-400)" }}>
        Save the order to see its payment attempts.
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
        <strong>Payment attempts</strong>
        {loading ? " · loading…" : ""}
      </div>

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
        {attempts.map((attempt) => {
          const received = formatReceivedAt(attempt.receivedAt);
          return (
            <div
              key={attempt.id}
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "4px",
                paddingBottom: "10px",
                borderBottom: "1px solid var(--theme-elevation-100, #f1f5f9)",
              }}
            >
              <span style={{ fontSize: "13px", fontWeight: 600 }}>
                {failureTypeLabel(attempt.type)}
              </span>
              <div
                style={{
                  fontSize: "12px",
                  lineHeight: 1.45,
                  color: "var(--theme-elevation-600, #475569)",
                }}
              >
                {received ? received : ""}
              </div>
              {attempt.eventId ? (
                <div
                  title={attempt.eventId}
                  style={{
                    fontSize: "11px",
                    color: "var(--theme-elevation-400, #94a3b8)",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {attempt.eventId}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
