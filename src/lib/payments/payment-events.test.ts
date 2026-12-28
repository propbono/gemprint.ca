import { beforeEach, describe, expect, it, vi } from "vitest";
import { markPaymentEventApplied, recordPaymentEvent } from "./payment-events";

const mocks = vi.hoisted(() => ({ getPayload: vi.fn() }));

vi.mock("payload", async (importOriginal) => {
  const actual = await importOriginal<typeof import("payload")>();
  return { ...actual, getPayload: mocks.getPayload };
});

type CreateArgs = { data: Record<string, unknown> };
type FindArgs = {
  collection: string;
  where: Record<string, unknown>;
  limit?: number;
};
type UpdateArgs = {
  collection: string;
  id: number;
  data: Record<string, unknown>;
};
type PaymentEventDoc = {
  id: number;
  status: "claimed" | "applied" | "recorded";
};

function makePayload(
  options: {
    create?: (args: CreateArgs) => Promise<unknown>;
    find?: (args: FindArgs) => Promise<{ docs: PaymentEventDoc[] }>;
    update?: (args: UpdateArgs) => Promise<unknown>;
  } = {}
) {
  return {
    create: vi.fn(options.create ?? (async () => ({ id: 1 }))),
    find: vi.fn(options.find ?? (async () => ({ docs: [] }))),
    update: vi.fn(options.update ?? (async () => ({ id: 1 }))),
  };
}

describe("recordPaymentEvent", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("records a new event", async () => {
    const payload = makePayload();
    mocks.getPayload.mockResolvedValue(payload);

    const result = await recordPaymentEvent({
      provider: "stripe",
      eventId: "evt_1",
      type: "checkout.session.completed",
      orderId: 42,
    });

    expect(result).toEqual({ isNew: true, id: 1 });
    expect(payload.create).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: "payment-events",
        data: expect.objectContaining({
          provider: "stripe",
          eventId: "evt_1",
          type: "checkout.session.completed",
          orderId: "42",
          status: "claimed",
        }),
      })
    );
  });

  it("persists the capture reference, amount, currency, outcome and terminal status", async () => {
    const payload = makePayload();
    mocks.getPayload.mockResolvedValue(payload);

    await recordPaymentEvent({
      provider: "paypal",
      eventId: "WH-DENIED-1",
      type: "PAYMENT.CAPTURE.DENIED",
      orderId: "42",
      reference: "CAP-2",
      gross: 150.86,
      currency: "cad",
      outcome: "failed",
      status: "recorded",
    });

    expect(payload.create).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: "payment-events",
        data: expect.objectContaining({
          provider: "paypal",
          eventId: "WH-DENIED-1",
          type: "PAYMENT.CAPTURE.DENIED",
          orderId: "42",
          reference: "CAP-2",
          gross: 150.86,
          currency: "cad",
          outcome: "failed",
          status: "recorded",
        }),
      })
    );
  });

  it("reports a duplicate when a row already exists after the insert fails", async () => {
    const payload = makePayload({
      create: async () => {
        throw new Error("unique constraint violated");
      },
      find: async () => ({ docs: [{ id: 7, status: "claimed" }] }),
    });
    mocks.getPayload.mockResolvedValue(payload);

    const result = await recordPaymentEvent({
      provider: "stripe",
      eventId: "evt_1",
    });

    expect(result).toEqual({ isNew: false, id: 7, status: "claimed" });
    expect(payload.find).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: "payment-events",
        where: {
          provider: { equals: "stripe" },
          eventId: { equals: "evt_1" },
        },
      })
    );
  });

  it("detects the duplicate by the existing row, not the error text", async () => {
    // The error message deliberately does not match any unique-violation text:
    // the reliable signal is the persisted row, not the driver's message.
    const payload = makePayload({
      create: async () => {
        throw new Error("connection reset by peer");
      },
      find: async () => ({ docs: [{ id: 7, status: "claimed" }] }),
    });
    mocks.getPayload.mockResolvedValue(payload);

    const result = await recordPaymentEvent({
      provider: "stripe",
      eventId: "evt_1",
    });

    expect(result).toEqual({ isNew: false, id: 7, status: "claimed" });
  });

  it("reports an applied duplicate by its persisted status", async () => {
    const payload = makePayload({
      create: async () => {
        throw new Error("connection reset by peer");
      },
      find: async () => ({ docs: [{ id: 7, status: "applied" }] }),
    });
    mocks.getPayload.mockResolvedValue(payload);

    const result = await recordPaymentEvent({
      provider: "stripe",
      eventId: "evt_1",
    });

    expect(result).toEqual({ isNew: false, id: 7, status: "applied" });
  });

  it("re-throws when the insert fails and no row exists", async () => {
    const payload = makePayload({
      create: async () => {
        throw new Error("connection refused");
      },
      find: async () => ({ docs: [] }),
    });
    mocks.getPayload.mockResolvedValue(payload);

    await expect(
      recordPaymentEvent({ provider: "stripe", eventId: "evt_1" })
    ).rejects.toThrow("connection refused");
  });
});

describe("markPaymentEventApplied", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("updates the claim row to applied by id", async () => {
    const payload = makePayload();
    mocks.getPayload.mockResolvedValue(payload);

    await markPaymentEventApplied(7);

    expect(payload.update).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: "payment-events",
        id: 7,
        data: { status: "applied" },
      })
    );
  });
});
