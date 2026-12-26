import { beforeEach, describe, expect, it, vi } from "vitest";
import { registerPaymentProvider, resetPaymentProviders } from "./registry";
import type { NormalizedPaymentEvent, PaymentProvider } from "./types";
import { handlePaymentWebhook } from "./webhook-router";

const mocks = vi.hoisted(() => ({
  markOrderPaid: vi.fn(),
  recordPaymentEvent: vi.fn(),
}));

vi.mock("./mark-order-paid", () => ({ markOrderPaid: mocks.markOrderPaid }));
vi.mock("./payment-events", () => ({
  recordPaymentEvent: mocks.recordPaymentEvent,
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
  mocks.recordPaymentEvent.mockResolvedValue({ isNew: true });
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

  it("dedupes a replay: 200 on both, and re-runs the idempotent apply", async () => {
    const seen = new Set<string>();
    mocks.recordPaymentEvent.mockImplementation(
      async (input: { provider: string; eventId: string }) => {
        const key = `${input.provider}:${input.eventId}`;
        if (seen.has(key)) return { isNew: false };
        seen.add(key);
        return { isNew: true };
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
    expect(mocks.markOrderPaid).toHaveBeenCalledTimes(2);
  });

  it("ignores non-paid outcomes", async () => {
    registerPaymentProvider(
      makeProvider(async () => paidEvent({ outcome: "failed" }))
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

  it("flags a duplicate paid event in the recorded type", async () => {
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
      expect.objectContaining({ type: "paid (duplicate)" })
    );
  });

  it("returns 500 and does not record the event when applying fails", async () => {
    mocks.markOrderPaid.mockResolvedValue({
      ok: false,
      error: "order not found",
    });
    registerPaymentProvider(
      makeProvider(async () => paidEvent({ gross: 100 }))
    );

    const result = await handlePaymentWebhook("fake", request, "{}");

    expect(result).toEqual({ status: 500, error: "order not found" });
    expect(mocks.recordPaymentEvent).not.toHaveBeenCalled();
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

  it("returns 500 and does not record when a paid event is missing an order id", async () => {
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

  it("returns 500 and does not record when a paid event is missing a reconcilable gross", async () => {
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
