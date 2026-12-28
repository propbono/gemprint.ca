import { describe, expect, it } from "vitest";
import {
  failureTypeLabel,
  formatAttemptAmount,
  formatReceivedAt,
  isFailureAttemptRow,
  isPaymentFailureType,
  isPaypalDeclinedAttempt,
  isPaypalFailureEvent,
  lastPaypalAttemptDeclined,
  latestPaypalAttemptRow,
  providerLabel,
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
    reference: null,
    gross: null,
    currency: null,
    outcome: null,
    ...overrides,
  };
}

function paypalRow(overrides: Partial<PaymentEventRow> = {}): PaymentEventRow {
  return row({
    provider: "paypal",
    eventId: "WH-DENIED-1",
    type: "PAYMENT.CAPTURE.DENIED",
    status: "recorded",
    reference: "CAP-2",
    gross: 150.86,
    currency: "cad",
    outcome: "failed",
    ...overrides,
  });
}

describe("isPaymentFailureType", () => {
  it.each([
    "checkout.session.async_payment_failed",
    "checkout.session.expired",
    "payment_intent.payment_failed",
    "PAYMENT.CAPTURE.PENDING",
    "PAYMENT.CAPTURE.DENIED",
  ])("recognises %s", (type) => {
    expect(isPaymentFailureType(type)).toBe(true);
  });

  it.each([
    "checkout.session.completed",
    "checkout.session.async_payment_succeeded",
    "PAYMENT.CAPTURE.COMPLETED",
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
    expect(failureTypeLabel("PAYMENT.CAPTURE.PENDING")).toBe("Capture pending");
    expect(failureTypeLabel("PAYMENT.CAPTURE.DENIED")).toBe("Capture denied");
  });

  it("labels a PayPal row normalized to failed (e.g. a synchronous decline)", () => {
    expect(failureTypeLabel("failed", "failed")).toBe("Capture failed");
    expect(failureTypeLabel("CHECKOUT.ORDER.APPROVED", "failed")).toBe(
      "Capture failed"
    );
  });

  it("falls back to the raw string for an unknown type", () => {
    expect(failureTypeLabel("charge.refunded")).toBe("charge.refunded");
    expect(failureTypeLabel(null)).toBe("");
  });
});

describe("isPaypalFailureEvent / isFailureAttemptRow", () => {
  it("matches PayPal pending and denied capture types only", () => {
    expect(
      isPaypalFailureEvent(paypalRow({ type: "PAYMENT.CAPTURE.PENDING" }))
    ).toBe(true);
    expect(
      isPaypalFailureEvent(paypalRow({ type: "PAYMENT.CAPTURE.DENIED" }))
    ).toBe(true);
    expect(
      isPaypalFailureEvent(
        paypalRow({ type: "PAYMENT.CAPTURE.COMPLETED", outcome: "paid" })
      )
    ).toBe(false);
    expect(isPaypalFailureEvent(row())).toBe(false);
    expect(isPaypalFailureEvent(null)).toBe(false);
  });

  it("treats a PayPal row normalized to failed as an attempt even with a non-capture type", () => {
    expect(
      isPaypalFailureEvent(paypalRow({ type: "failed", outcome: "failed" }))
    ).toBe(true);
    expect(
      isFailureAttemptRow(paypalRow({ type: "failed", outcome: "failed" }))
    ).toBe(true);
  });

  it("keeps Stripe failure rows as attempts and ignores paid/ignored rows", () => {
    expect(isFailureAttemptRow(row())).toBe(true);
    expect(
      isFailureAttemptRow(row({ type: "checkout.session.completed" }))
    ).toBe(false);
    expect(
      isFailureAttemptRow(
        paypalRow({ type: "PAYMENT.CAPTURE.COMPLETED", outcome: "paid" })
      )
    ).toBe(false);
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

  it("includes PayPal pending, denied and failed-capture rows alongside Stripe", () => {
    const attempts = selectFailureAttempts(
      [
        row({
          id: 1,
          type: "payment_intent.payment_failed",
          receivedAt: "2026-12-24T00:00:00.000Z",
        }),
        paypalRow({
          id: 2,
          type: "PAYMENT.CAPTURE.PENDING",
          outcome: "ignored",
          receivedAt: "2026-12-24T10:00:00.000Z",
        }),
        paypalRow({
          id: 3,
          type: "PAYMENT.CAPTURE.DENIED",
          receivedAt: "2026-12-24T15:48:00.000Z",
        }),
        paypalRow({
          id: 4,
          type: "failed",
          outcome: "failed",
          receivedAt: "2026-12-25T09:00:00.000Z",
        }),
        paypalRow({
          id: 5,
          type: "PAYMENT.CAPTURE.COMPLETED",
          outcome: "paid",
          receivedAt: "2026-12-25T10:00:00.000Z",
        }),
        paypalRow({
          id: 6,
          type: "PAYMENT.CAPTURE.DENIED",
          orderId: "99",
          receivedAt: "2026-12-25T11:00:00.000Z",
        }),
      ],
      42
    );

    expect(attempts.map((attempt) => attempt.id)).toEqual([4, 3, 2, 1]);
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
      reference: null,
      gross: null,
      currency: null,
      outcome: null,
    });
  });

  it("carries the PayPal audit columns (reference/gross/currency/outcome)", () => {
    expect(
      toPaymentEventRow({
        id: 8,
        provider: "paypal",
        eventId: "WH-DENIED-1",
        type: "PAYMENT.CAPTURE.DENIED",
        orderId: "42",
        status: "recorded",
        receivedAt: "2026-12-24T15:48:00.000Z",
        reference: "CAP-2",
        gross: 150.86,
        currency: "cad",
        outcome: "failed",
      })
    ).toMatchObject({
      reference: "CAP-2",
      gross: 150.86,
      currency: "cad",
      outcome: "failed",
    });
  });
});

describe("formatAttemptAmount", () => {
  it("formats the attempted amount with its currency", () => {
    expect(formatAttemptAmount(paypalRow())).toBe("150.86 CAD");
    expect(formatAttemptAmount(paypalRow({ gross: 100, currency: null }))).toBe(
      "100.00"
    );
    expect(formatAttemptAmount(paypalRow({ gross: null }))).toBe("");
  });
});

describe("providerLabel", () => {
  it("maps known provider ids to operator-friendly names", () => {
    expect(providerLabel("paypal")).toBe("PayPal");
    expect(providerLabel("stripe")).toBe("Stripe");
    expect(providerLabel("interac")).toBe("Interac e-Transfer");
    expect(providerLabel("other")).toBe("other");
    expect(providerLabel(null)).toBe("");
  });
});

describe("isPaypalDeclinedAttempt / latestPaypalAttemptRow / lastPaypalAttemptDeclined", () => {
  it("treats a failed or DENIED PayPal row as declined, never a pending or paid one", () => {
    expect(isPaypalDeclinedAttempt(paypalRow({ outcome: "failed" }))).toBe(
      true
    );
    expect(
      isPaypalDeclinedAttempt(
        paypalRow({ type: "PAYMENT.CAPTURE.DENIED", outcome: "failed" })
      )
    ).toBe(true);
    expect(
      isPaypalDeclinedAttempt(
        paypalRow({ type: "PAYMENT.CAPTURE.PENDING", outcome: "ignored" })
      )
    ).toBe(false);
    expect(
      isPaypalDeclinedAttempt(
        paypalRow({ type: "PAYMENT.CAPTURE.COMPLETED", outcome: "paid" })
      )
    ).toBe(false);
    expect(isPaypalDeclinedAttempt(row())).toBe(false);
    expect(isPaypalDeclinedAttempt(null)).toBe(false);
  });

  it("picks the newest PayPal attempt for the order", () => {
    const latest = latestPaypalAttemptRow(
      [
        paypalRow({ id: 1, receivedAt: "2026-12-24T10:00:00.000Z" }),
        paypalRow({ id: 2, receivedAt: "2026-12-24T15:48:00.000Z" }),
        row({ id: 3, receivedAt: "2026-12-25T00:00:00.000Z" }),
        paypalRow({
          id: 4,
          orderId: "99",
          receivedAt: "2026-12-26T00:00:00.000Z",
        }),
      ],
      42
    );
    expect(latest?.id).toBe(2);
    expect(latestPaypalAttemptRow([], 42)).toBeNull();
  });

  it("reports a declined latest attempt and false when a later attempt is pending or paid", () => {
    expect(
      lastPaypalAttemptDeclined(
        [paypalRow({ id: 1, receivedAt: "2026-12-24T15:48:00.000Z" })],
        42
      )
    ).toBe(true);

    // A newer PENDING attempt (still processing) supersedes the decline.
    expect(
      lastPaypalAttemptDeclined(
        [
          paypalRow({
            id: 1,
            type: "PAYMENT.CAPTURE.DENIED",
            outcome: "failed",
            receivedAt: "2026-12-24T15:48:00.000Z",
          }),
          paypalRow({
            id: 2,
            type: "PAYMENT.CAPTURE.PENDING",
            outcome: "ignored",
            receivedAt: "2026-12-24T15:50:00.000Z",
          }),
        ],
        42
      )
    ).toBe(false);

    expect(lastPaypalAttemptDeclined([], 42)).toBe(false);
    expect(lastPaypalAttemptDeclined([row()], 42)).toBe(false);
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
