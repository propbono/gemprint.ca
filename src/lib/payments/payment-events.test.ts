import { beforeEach, describe, expect, it, vi } from "vitest";
import { recordPaymentEvent, releasePaymentEvent } from "./payment-events";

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
type DeleteArgs = {
  collection: string;
  where: Record<string, unknown>;
};

function makePayload(
  options: {
    create?: (args: CreateArgs) => Promise<unknown>;
    find?: (args: FindArgs) => Promise<{ docs: Array<{ id: number }> }>;
    delete?: (args: DeleteArgs) => Promise<unknown>;
  } = {}
) {
  return {
    create: vi.fn(options.create ?? (async () => ({ id: 1 }))),
    find: vi.fn(options.find ?? (async () => ({ docs: [] }))),
    delete: vi.fn(options.delete ?? (async () => ({}))),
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

  it("reports a duplicate when a row already exists after the insert fails", async () => {
    const payload = makePayload({
      create: async () => {
        throw new Error("unique constraint violated");
      },
      find: async () => ({ docs: [{ id: 7 }] }),
    });
    mocks.getPayload.mockResolvedValue(payload);

    const result = await recordPaymentEvent({
      provider: "stripe",
      eventId: "evt_1",
    });

    expect(result).toEqual({ isNew: false });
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
      find: async () => ({ docs: [{ id: 7 }] }),
    });
    mocks.getPayload.mockResolvedValue(payload);

    const result = await recordPaymentEvent({
      provider: "stripe",
      eventId: "evt_1",
    });

    expect(result).toEqual({ isNew: false });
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

describe("releasePaymentEvent", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("deletes the claim row by its unique key", async () => {
    const payload = makePayload();
    mocks.getPayload.mockResolvedValue(payload);

    await releasePaymentEvent("stripe", "evt_1");

    expect(payload.delete).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: "payment-events",
        where: {
          provider: { equals: "stripe" },
          eventId: { equals: "evt_1" },
        },
      })
    );
  });
});
