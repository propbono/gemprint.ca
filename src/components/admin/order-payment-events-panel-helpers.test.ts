import { describe, expect, it } from "vitest";
import {
  type PaymentEventRow,
  formatAttemptAmount,
  formatReceivedAt,
  isPaypalFailureEvent,
  latestPaypalFailureEvent,
  paymentEventsEndpoint,
  paypalFailureTypeLabel,
} from "./order-payment-events-panel-helpers";

function row(overrides: Partial<PaymentEventRow> = {}): PaymentEventRow {
  return {
    id: 1,
    provider: "paypal",
    eventId: "WH-EVT-1",
    type: "PAYMENT.CAPTURE.DENIED",
    status: "claimed",
    orderId: "42",
    receivedAt: "2026-12-24T15:48:00.000Z",
    ...overrides,
  };
}

describe("isPaypalFailureEvent", () => {
  it("matches PayPal pending and denied capture types only", () => {
    expect(isPaypalFailureEvent(row({ type: "PAYMENT.CAPTURE.DENIED" }))).toBe(
      true
    );
    expect(isPaypalFailureEvent(row({ type: "PAYMENT.CAPTURE.PENDING" }))).toBe(
      true
    );
    expect(
      isPaypalFailureEvent(row({ type: "PAYMENT.CAPTURE.COMPLETED" }))
    ).toBe(false);
    expect(isPaypalFailureEvent(row({ provider: "stripe" }))).toBe(false);
    expect(isPaypalFailureEvent(row({ type: null }))).toBe(false);
    expect(isPaypalFailureEvent(null)).toBe(false);
  });

  it("matches a synchronously declined approved-order capture by failed outcome", () => {
    expect(
      isPaypalFailureEvent(
        row({
          type: "CHECKOUT.ORDER.APPROVED",
          outcome: "failed",
          reference: "ORDER-1",
          gross: 150.86,
          currency: "cad",
        })
      )
    ).toBe(true);
    expect(
      isPaypalFailureEvent(
        row({ type: "CHECKOUT.ORDER.APPROVED", outcome: "ignored" })
      )
    ).toBe(false);
    expect(
      isPaypalFailureEvent(row({ type: "failed", outcome: "failed" }))
    ).toBe(true);
  });
});

describe("latestPaypalFailureEvent", () => {
  it("returns the newest PayPal pending/denied event", () => {
    const result = latestPaypalFailureEvent([
      row({ id: 1, receivedAt: "2026-12-24T10:00:00.000Z" }),
      row({
        id: 2,
        type: "PAYMENT.CAPTURE.PENDING",
        receivedAt: "2026-12-24T15:48:00.000Z",
      }),
      row({
        id: 3,
        type: "PAYMENT.CAPTURE.COMPLETED",
        receivedAt: "2026-12-25T00:00:00.000Z",
      }),
      row({
        id: 4,
        provider: "stripe",
        type: "PAYMENT.CAPTURE.DENIED",
        receivedAt: "2026-12-25T01:00:00.000Z",
      }),
    ]);
    expect(result?.id).toBe(2);
  });

  it("returns null when there is no PayPal failure event", () => {
    expect(
      latestPaypalFailureEvent([
        row({ type: "PAYMENT.CAPTURE.COMPLETED" }),
        row({ provider: "stripe", type: "checkout.session.completed" }),
      ])
    ).toBeNull();
    expect(latestPaypalFailureEvent([])).toBeNull();
    expect(latestPaypalFailureEvent(null)).toBeNull();
  });

  it("handles rows with missing receivedAt by preferring the one with a timestamp", () => {
    const result = latestPaypalFailureEvent([
      row({ id: 1, receivedAt: null }),
      row({ id: 2, receivedAt: "2026-12-24T15:48:00.000Z" }),
    ]);
    expect(result?.id).toBe(2);
  });
});

describe("paypalFailureTypeLabel", () => {
  it("maps the failure event types to operator labels", () => {
    expect(paypalFailureTypeLabel("PAYMENT.CAPTURE.PENDING")).toBe(
      "Capture pending"
    );
    expect(paypalFailureTypeLabel("PAYMENT.CAPTURE.DENIED")).toBe(
      "Capture denied"
    );
    expect(paypalFailureTypeLabel("PAYMENT.CAPTURE.COMPLETED")).toBe(
      "PAYMENT.CAPTURE.COMPLETED"
    );
    expect(paypalFailureTypeLabel("CHECKOUT.ORDER.APPROVED", "failed")).toBe(
      "Capture failed"
    );
    expect(paypalFailureTypeLabel("failed", "failed")).toBe("Capture failed");
    expect(paypalFailureTypeLabel(null)).toBe("Unknown event");
  });
});

describe("formatAttemptAmount", () => {
  it("formats the provider-reported gross and currency", () => {
    expect(formatAttemptAmount(row({ gross: 150.86, currency: "cad" }))).toBe(
      "150.86 CAD"
    );
    expect(formatAttemptAmount(row({ gross: 100, currency: null }))).toBe(
      "100.00"
    );
    expect(formatAttemptAmount(row({ gross: null }))).toBe("");
    expect(formatAttemptAmount(row({ gross: undefined }))).toBe("");
  });
});

describe("formatReceivedAt", () => {
  it("formats a timestamp and rejects invalid/empty values", () => {
    expect(formatReceivedAt("2026-12-24T15:48:00.000Z")).toBe(
      "2026-12-24 15:48 UTC"
    );
    expect(formatReceivedAt(null)).toBe("");
    expect(formatReceivedAt("not a date")).toBe("");
  });
});

describe("paymentEventsEndpoint", () => {
  it("builds the order payment-events endpoint URL", () => {
    expect(paymentEventsEndpoint("/api", 1530)).toBe(
      "/api/orders/1530/payment-events"
    );
  });
});
