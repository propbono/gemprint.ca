import { beforeEach, describe, expect, it, vi } from "vitest";
import { registerPaymentProvider, resetPaymentProviders } from "./registry";
import type { NormalizedPaymentEvent, PaymentProvider } from "./types";
import { handlePaymentWebhook } from "./webhook-router";

const mocks = vi.hoisted(() => ({
  markOrderPaid: vi.fn(),
  recordPaymentEvent: vi.fn(),
  markPaymentEventApplied: vi.fn(),
}));

vi.mock("./mark-order-paid", () => ({ markOrderPaid: mocks.markOrderPaid }));
vi.mock("./payment-events", () => ({
  recordPaymentEvent: mocks.recordPaymentEvent,
  markPaymentEventApplied: mocks.markPaymentEventApplied,
}));

function makeProvider(
  verify: (request: Request) => Promise<NormalizedPaymentEvent | null>
): PaymentProvider {
  return {
    id: "fake",
    label: "Fake",
    description: "Test rail",
    mode: "automatic",
    enabled: () => true,
    start: async () => ({ kind: "error", message: "unused" }),
    verifyAndParseWebhook: verify,
  };
}

const request = new Request("http://localhost/api/payments/webhook/fake", {
  method: "POST",
  body: "{}",
});

function paidEvent(
  overrides: Partial<NormalizedPaymentEvent> = {}
): NormalizedPaymentEvent {
  return {
    provider: "fake",
    eventId: "evt_1",
    orderId: 42,
    reference: "ref_1",
    outcome: "paid",
    ...overrides,
  };
}

beforeEach(() => {
  resetPaymentProviders();
  vi.clearAllMocks();
  mocks.recordPaymentEvent.mockResolvedValue({ isNew: true, id: 1 });
  mocks.markPaymentEventApplied.mockResolvedValue(undefined);
  mocks.markOrderPaid.mockResolvedValue({
    ok: true,
    order: {},
    alreadyPaid: false,
  });
});

describe("handlePaymentWebhook", () => {
  it("returns 404 for an unknown provider", async () => {
    const result = await handlePaymentWebhook("missing", request, "{}");
    expect(result).toEqual({ status: 404, error: "unknown payment provider" });
  });

  it("returns 404 for a disabled provider", async () => {
    registerPaymentProvider({
      ...makeProvider(async () => null),
      enabled: () => false,
    });
    const result = await handlePaymentWebhook("fake", request, "{}");
    expect(result.status).toBe(404);
  });

  it("returns 400 when the webhook cannot be verified", async () => {
    registerPaymentProvider(makeProvider(async () => null));
    const result = await handlePaymentWebhook("fake", request, "{}");
    expect(result).toEqual({ status: 400, error: "invalid webhook signature" });
  });

  it("returns 400 when verification throws", async () => {
    registerPaymentProvider(
      makeProvider(async () => {
        throw new Error("bad signature");
      })
    );
    const result = await handlePaymentWebhook("fake", request, "{}");
    expect(result).toEqual({ status: 400, error: "invalid webhook signature" });
  });

  it("returns a retryable 500 when the provider's post-verify resolver throws", async () => {
    registerPaymentProvider({
      ...makeProvider(async () =>
        paidEvent({ outcome: "ignored", gross: 100 })
      ),
      resolveWebhookEvent: async () => {
        throw new Error("capture failed");
      },
    });

    const result = await handlePaymentWebhook("fake", request, "{}");

    expect(result).toEqual({
      status: 500,
      error: "payment webhook could not be applied",
    });
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
    expect(mocks.recordPaymentEvent).not.toHaveBeenCalled();
  });

  it("applies the event returned by the provider's post-verify resolver", async () => {
    registerPaymentProvider({
      ...makeProvider(async () => paidEvent({ outcome: "ignored" })),
      resolveWebhookEvent: async (event) => ({
        ...event,
        outcome: "paid",
        gross: 100,
      }),
    });

    const result = await handlePaymentWebhook("fake", request, "{}");

    expect(result.status).toBe(200);
    expect(mocks.markOrderPaid).toHaveBeenCalledWith(
      42,
      expect.objectContaining({ gross: 100 })
    );
  });

  it("claims the dedupe row before applying the outcome", async () => {
    registerPaymentProvider(
      makeProvider(async () => paidEvent({ gross: 100 }))
    );

    await handlePaymentWebhook("fake", request, "{}");

    const claimOrder = mocks.recordPaymentEvent.mock.invocationCallOrder[0];
    const applyOrder = mocks.markOrderPaid.mock.invocationCallOrder[0];
    expect(claimOrder).toBeLessThan(applyOrder);
    expect(mocks.recordPaymentEvent).toHaveBeenCalledWith(
      expect.objectContaining({ provider: "fake", eventId: "evt_1" })
    );
    expect(mocks.markPaymentEventApplied).toHaveBeenCalledWith(1);
  });

  it("returns 200 without applying when the claim is a duplicate (concurrent/replay)", async () => {
    mocks.recordPaymentEvent.mockResolvedValue({
      isNew: false,
      id: 1,
      status: "applied",
    });
    registerPaymentProvider(
      makeProvider(async () => paidEvent({ gross: 100 }))
    );

    const result = await handlePaymentWebhook("fake", request, "{}");

    expect(result).toEqual({ status: 200 });
    expect(mocks.recordPaymentEvent).toHaveBeenCalledTimes(1);
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
    expect(mocks.markPaymentEventApplied).not.toHaveBeenCalled();
  });

  it("dedupes a replay: 200 on both, but the duplicate never re-applies", async () => {
    const seen = new Set<string>();
    mocks.recordPaymentEvent.mockImplementation(
      async (input: { provider: string; eventId: string }) => {
        const key = `${input.provider}:${input.eventId}`;
        if (seen.has(key)) return { isNew: false, id: 1, status: "applied" };
        seen.add(key);
        return { isNew: true, id: 1 };
      }
    );

    registerPaymentProvider(
      makeProvider(async () => paidEvent({ gross: 100 }))
    );

    const first = await handlePaymentWebhook("fake", request, "{}");
    const second = await handlePaymentWebhook("fake", request, "{}");

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(mocks.recordPaymentEvent).toHaveBeenCalledTimes(2);
    expect(mocks.markOrderPaid).toHaveBeenCalledTimes(1);
  });

  it("ignores non-paid outcomes and records them with the right type", async () => {
    registerPaymentProvider(
      makeProvider(async () => paidEvent({ outcome: "failed" }))
    );

    const result = await handlePaymentWebhook("fake", request, "{}");

    expect(result).toEqual({ status: 200 });
    expect(mocks.recordPaymentEvent).toHaveBeenCalledTimes(1);
    expect(mocks.recordPaymentEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: "failed" })
    );
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
    expect(mocks.markPaymentEventApplied).not.toHaveBeenCalled();
    expect(mocks.recordPaymentEvent).toHaveBeenCalledWith(
      expect.objectContaining({ status: "recorded" })
    );
  });

  it("answers 200 on a duplicate non-paid delivery without marking it applied", async () => {
    mocks.recordPaymentEvent.mockResolvedValue({
      isNew: false,
      id: 1,
      status: "applied",
    });
    registerPaymentProvider(
      makeProvider(async () => paidEvent({ outcome: "ignored" }))
    );

    const result = await handlePaymentWebhook("fake", request, "{}");

    expect(result).toEqual({ status: 200 });
    expect(mocks.markPaymentEventApplied).not.toHaveBeenCalled();
  });

  it("returns 500 when recording a non-paid event fails", async () => {
    mocks.recordPaymentEvent.mockRejectedValue(new Error("db down"));
    registerPaymentProvider(
      makeProvider(async () => paidEvent({ outcome: "failed" }))
    );

    const result = await handlePaymentWebhook("fake", request, "{}");

    expect(result).toEqual({
      status: 500,
      error: "payment webhook could not be applied",
    });
    expect(mocks.markPaymentEventApplied).not.toHaveBeenCalled();
  });

  it("records a denied capture with its capture id, amount and terminal recorded status without marking paid", async () => {
    registerPaymentProvider(
      makeProvider(async () =>
        paidEvent({
          outcome: "failed",
          orderId: "42",
          reference: "CAP-2",
          gross: 150.86,
          currency: "cad",
          rawType: "PAYMENT.CAPTURE.DENIED",
        })
      )
    );

    const result = await handlePaymentWebhook("fake", request, "{}");

    expect(result).toEqual({ status: 200 });
    expect(mocks.recordPaymentEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: "fake",
        eventId: "evt_1",
        type: "PAYMENT.CAPTURE.DENIED",
        orderId: "42",
        reference: "CAP-2",
        gross: 150.86,
        currency: "cad",
        outcome: "failed",
        status: "recorded",
      })
    );
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
    expect(mocks.markPaymentEventApplied).not.toHaveBeenCalled();
  });

  it("records a pending capture without mutating the order (retry stays possible)", async () => {
    registerPaymentProvider(
      makeProvider(async () =>
        paidEvent({
          outcome: "ignored",
          orderId: "42",
          rawType: "PAYMENT.CAPTURE.PENDING",
        })
      )
    );

    const result = await handlePaymentWebhook("fake", request, "{}");

    expect(result).toEqual({ status: 200 });
    expect(mocks.recordPaymentEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "PAYMENT.CAPTURE.PENDING",
        orderId: "42",
        outcome: "ignored",
        status: "recorded",
      })
    );
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
    expect(mocks.markPaymentEventApplied).not.toHaveBeenCalled();
  });

  it("answers 200 on a duplicate non-paid delivery without a second side effect", async () => {
    mocks.recordPaymentEvent.mockResolvedValue({
      isNew: false,
      id: 1,
      status: "claimed",
    });
    registerPaymentProvider(
      makeProvider(async () =>
        paidEvent({
          outcome: "failed",
          orderId: "42",
          rawType: "PAYMENT.CAPTURE.DENIED",
        })
      )
    );

    const result = await handlePaymentWebhook("fake", request, "{}");

    expect(result).toEqual({ status: 200 });
    expect(mocks.recordPaymentEvent).toHaveBeenCalledTimes(1);
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
  });

  it("marks the order paid for a paid outcome", async () => {
    registerPaymentProvider(
      makeProvider(async () => paidEvent({ gross: 100 }))
    );

    const result = await handlePaymentWebhook("fake", request, "{}");

    expect(result).toEqual({ status: 200 });
    expect(mocks.markOrderPaid).toHaveBeenCalledTimes(1);
    const [orderId, input] = mocks.markOrderPaid.mock.calls[0];
    expect(orderId).toBe(42);
    expect(input).toMatchObject({ provider: "fake", reference: "ref_1" });
  });

  it("records the raw provider type when present", async () => {
    registerPaymentProvider(
      makeProvider(async () =>
        paidEvent({ gross: 100, rawType: "checkout.session.completed" })
      )
    );

    await handlePaymentWebhook("fake", request, "{}");

    expect(mocks.recordPaymentEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: "checkout.session.completed" })
    );
  });

  it("does not suffix a new event with (duplicate) when the order is already paid", async () => {
    mocks.markOrderPaid.mockResolvedValue({
      ok: true,
      order: {},
      alreadyPaid: true,
    });
    registerPaymentProvider(
      makeProvider(async () => paidEvent({ gross: 100 }))
    );

    const result = await handlePaymentWebhook("fake", request, "{}");

    expect(result).toEqual({ status: 200 });
    expect(mocks.recordPaymentEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: "paid" })
    );
  });

  it("keeps the claim and returns 500 when applying fails", async () => {
    mocks.markOrderPaid.mockResolvedValue({
      ok: false,
      error: "order not found",
    });
    registerPaymentProvider(
      makeProvider(async () => paidEvent({ gross: 100 }))
    );

    const result = await handlePaymentWebhook("fake", request, "{}");

    expect(result).toEqual({ status: 500, error: "order not found" });
    expect(mocks.recordPaymentEvent).toHaveBeenCalledTimes(1);
    expect(mocks.markPaymentEventApplied).not.toHaveBeenCalled();
  });

  it("returns 500 when marking a paid event applied fails", async () => {
    mocks.markPaymentEventApplied.mockRejectedValue(new Error("db down"));
    registerPaymentProvider(
      makeProvider(async () => paidEvent({ gross: 100 }))
    );

    const result = await handlePaymentWebhook("fake", request, "{}");

    expect(result).toEqual({
      status: 500,
      error: "payment webhook could not be applied",
    });
    expect(mocks.markOrderPaid).toHaveBeenCalledTimes(1);
  });

  it("re-attempts a claimed duplicate on the retry after a failed apply", async () => {
    mocks.recordPaymentEvent
      .mockResolvedValueOnce({ isNew: true, id: 1 })
      .mockResolvedValue({ isNew: false, id: 1, status: "claimed" });
    mocks.markOrderPaid
      .mockResolvedValueOnce({ ok: false, error: "order not found" })
      .mockResolvedValue({ ok: true, order: {}, alreadyPaid: false });
    registerPaymentProvider(
      makeProvider(async () => paidEvent({ gross: 100 }))
    );

    const first = await handlePaymentWebhook("fake", request, "{}");
    const second = await handlePaymentWebhook("fake", request, "{}");

    expect(first).toEqual({ status: 500, error: "order not found" });
    expect(second).toEqual({ status: 200 });
    expect(mocks.recordPaymentEvent).toHaveBeenCalledTimes(2);
    expect(mocks.markOrderPaid).toHaveBeenCalledTimes(2);
    expect(mocks.markPaymentEventApplied).toHaveBeenCalledTimes(1);
    expect(mocks.markPaymentEventApplied).toHaveBeenCalledWith(1);
  });

  it("returns 500 when the claim itself fails", async () => {
    mocks.recordPaymentEvent.mockRejectedValue(new Error("db down"));
    registerPaymentProvider(
      makeProvider(async () => paidEvent({ gross: 100 }))
    );

    const result = await handlePaymentWebhook("fake", request, "{}");

    expect(result).toEqual({
      status: 500,
      error: "payment webhook could not be applied",
    });
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
  });

  it("passes gross and fee through to markOrderPaid", async () => {
    registerPaymentProvider(
      makeProvider(async () => paidEvent({ gross: 100, fee: 2.9 }))
    );

    await handlePaymentWebhook("fake", request, "{}");

    const input = mocks.markOrderPaid.mock.calls[0][1];
    expect(input.gross).toBe(100);
    expect(input.fee).toBe(2.9);
  });

  it("returns 500 and does not claim when a paid event is missing an order id", async () => {
    registerPaymentProvider(
      makeProvider(async () => paidEvent({ orderId: null, gross: 100 }))
    );

    const result = await handlePaymentWebhook("fake", request, "{}");

    expect(result).toEqual({
      status: 500,
      error: "paid event is missing an order id",
    });
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
    expect(mocks.recordPaymentEvent).not.toHaveBeenCalled();
  });

  it("returns 500 and does not claim when a paid event is missing a reconcilable gross", async () => {
    registerPaymentProvider(makeProvider(async () => paidEvent()));

    const result = await handlePaymentWebhook("fake", request, "{}");

    expect(result).toEqual({
      status: 500,
      error: "paid event is missing a reconcilable gross amount",
    });
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
    expect(mocks.recordPaymentEvent).not.toHaveBeenCalled();
  });
});
