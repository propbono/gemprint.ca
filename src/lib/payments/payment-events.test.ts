import { beforeEach, describe, expect, it, vi } from "vitest";
import { recordPaymentEvent } from "./payment-events";

const mocks = vi.hoisted(() => ({ getPayload: vi.fn() }));

vi.mock("payload", async (importOriginal) => {
  const actual = await importOriginal<typeof import("payload")>();
  return { ...actual, getPayload: mocks.getPayload };
});

function makePayload(
  create: (args: { data: Record<string, unknown> }) => Promise<unknown>
) {
  return { create: vi.fn(create) };
}

describe("recordPaymentEvent", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("records a new event", async () => {
    const payload = makePayload(async () => ({}));
    mocks.getPayload.mockResolvedValue(payload);

    const result = await recordPaymentEvent({
      provider: "stripe",
      eventId: "evt_1",
      type: "checkout.session.completed",
      orderId: 42,
    });

    expect(result).toEqual({ isNew: true });
    expect(payload.create).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: "payment-events",
        data: expect.objectContaining({
          provider: "stripe",
          eventId: "evt_1",
          type: "checkout.session.completed",
          orderId: "42",
        }),
      })
    );
  });

  it("reports a replay (unique violation) as not new", async () => {
    const payload = makePayload(async () => {
      throw new Error(
        'duplicate key value violates unique constraint "payment_events_provider_event_id_idx"'
      );
    });
    mocks.getPayload.mockResolvedValue(payload);

    const result = await recordPaymentEvent({
      provider: "stripe",
      eventId: "evt_1",
    });

    expect(result).toEqual({ isNew: false });
  });

  it("re-throws non-unique errors", async () => {
    const payload = makePayload(async () => {
      throw new Error("connection refused");
    });
    mocks.getPayload.mockResolvedValue(payload);

    await expect(
      recordPaymentEvent({ provider: "stripe", eventId: "evt_1" })
    ).rejects.toThrow("connection refused");
  });
});
