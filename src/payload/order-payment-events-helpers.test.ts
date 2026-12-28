import { describe, expect, it } from "vitest";
import {
  failureTypeLabel,
  formatReceivedAt,
  isPaymentFailureType,
  selectFailureAttempts,
  toPaymentEventRow,
  type PaymentEventRow,
} from "./order-payment-events-helpers";

function row(overrides: Partial<PaymentEventRow> = {}): PaymentEventRow {
  return {
    id: 1,
    provider: "stripe",
    eventId: "evt_1",
    type: "payment_intent.payment_failed",
    orderId: "42",
    status: "claimed",
    receivedAt: "2026-12-26T00:16:00.000Z",
    ...overrides,
  };
}

describe("isPaymentFailureType", () => {
  it.each([
    "checkout.session.async_payment_failed",
    "checkout.session.expired",
    "payment_intent.payment_failed",
  ])("recognises %s", (type) => {
    expect(isPaymentFailureType(type)).toBe(true);
  });

  it.each([
    "checkout.session.completed",
    "checkout.session.async_payment_succeeded",
    "charge.refunded",
    "paid",
    "failed",
    "",
    null,
    undefined,
  ])("rejects %s", (type) => {
    expect(isPaymentFailureType(type)).toBe(false);
  });
});

describe("failureTypeLabel", () => {
  it("maps each failure type to an operator label", () => {
    expect(failureTypeLabel("payment_intent.payment_failed")).toBe(
      "Card payment failed"
    );
    expect(failureTypeLabel("checkout.session.expired")).toBe(
      "Checkout session expired"
    );
    expect(failureTypeLabel("checkout.session.async_payment_failed")).toBe(
      "Card payment failed (async)"
    );
  });

  it("falls back to the raw string for an unknown type", () => {
    expect(failureTypeLabel("charge.refunded")).toBe("charge.refunded");
    expect(failureTypeLabel(null)).toBe("");
  });
});

describe("selectFailureAttempts", () => {
  it("keeps only failure types for this order, newest first", () => {
    const attempts = selectFailureAttempts(
      [
        row({ id: 1, receivedAt: "2026-12-24T00:00:00.000Z" }),
        row({
          id: 2,
          type: "checkout.session.completed",
          receivedAt: "2026-12-26T00:00:00.000Z",
        }),
        row({
          id: 3,
          type: "checkout.session.expired",
          receivedAt: "2026-12-25T00:00:00.000Z",
        }),
        row({ id: 4, orderId: "99", type: "payment_intent.payment_failed" }),
        row({ id: 5, type: "ignored", receivedAt: "2026-12-26T01:00:00.000Z" }),
      ],
      42
    );

    expect(attempts.map((attempt) => attempt.id)).toEqual([3, 1]);
  });

  it("returns an empty list when nothing matches", () => {
    expect(
      selectFailureAttempts([row({ type: "paid" }), row({ orderId: "7" })], 42)
    ).toEqual([]);
    expect(selectFailureAttempts([], 42)).toEqual([]);
  });
});

describe("toPaymentEventRow", () => {
  it("maps a payment-events document to the panel shape", () => {
    expect(
      toPaymentEventRow({
        id: 7,
        provider: "stripe",
        eventId: "evt_1",
        type: "checkout.session.expired",
        orderId: "42",
        status: "claimed",
        receivedAt: "2026-12-26T00:16:00.000Z",
      })
    ).toEqual({
      id: 7,
      provider: "stripe",
      eventId: "evt_1",
      type: "checkout.session.expired",
      orderId: "42",
      status: "claimed",
      receivedAt: "2026-12-26T00:16:00.000Z",
    });
  });
});

describe("formatReceivedAt", () => {
  it("formats an ISO timestamp as a short UTC string", () => {
    expect(formatReceivedAt("2026-12-26T00:16:00.000Z")).toBe(
      "2026-12-26 00:16 UTC"
    );
  });

  it("returns an empty string for missing or invalid values", () => {
    expect(formatReceivedAt(null)).toBe("");
    expect(formatReceivedAt(undefined)).toBe("");
    expect(formatReceivedAt("not a date")).toBe("");
  });
});
