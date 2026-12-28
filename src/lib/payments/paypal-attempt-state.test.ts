import { beforeEach, describe, expect, it, vi } from "vitest";
import { latestPaypalAttemptDeclined } from "./paypal-attempt-state";

const mocks = vi.hoisted(() => ({ getPayload: vi.fn() }));

vi.mock("payload", async (importOriginal) => {
  const actual = await importOriginal<typeof import("payload")>();
  return { ...actual, getPayload: mocks.getPayload };
});

function paypalEvent(overrides: Record<string, unknown> = {}) {
  return {
    id: 1,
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
    ...overrides,
  };
}

describe("latestPaypalAttemptDeclined", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("reads a declined PayPal attempt from payment-events", async () => {
    const docs = [paypalEvent()];
    mocks.getPayload.mockResolvedValue({
      find: vi.fn(async () => ({ docs })),
    });

    await expect(latestPaypalAttemptDeclined(42)).resolves.toBe(true);
    expect(mocks.getPayload).toHaveBeenCalled();
  });

  it("returns false when the newest PayPal attempt is still pending or completed", async () => {
    mocks.getPayload.mockResolvedValue({
      find: vi.fn(async () => ({
        docs: [
          paypalEvent({
            id: 2,
            type: "PAYMENT.CAPTURE.PENDING",
            outcome: "ignored",
          }),
        ],
      })),
    });

    await expect(latestPaypalAttemptDeclined(42)).resolves.toBe(false);
  });

  it("returns false for an order with no payment events", async () => {
    mocks.getPayload.mockResolvedValue({
      find: vi.fn(async () => ({ docs: [] })),
    });

    await expect(latestPaypalAttemptDeclined(42)).resolves.toBe(false);
  });

  it("returns false without querying for a missing order id", async () => {
    await expect(latestPaypalAttemptDeclined(null)).resolves.toBe(false);
    await expect(latestPaypalAttemptDeclined("")).resolves.toBe(false);
    expect(mocks.getPayload).not.toHaveBeenCalled();
  });

  it("degrades to false when the database read fails", async () => {
    mocks.getPayload.mockRejectedValue(new Error("db down"));

    await expect(latestPaypalAttemptDeclined(42)).resolves.toBe(false);
  });
});
