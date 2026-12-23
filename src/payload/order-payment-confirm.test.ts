import type { Order } from "@/payload-types";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getPayload: vi.fn() }));

vi.mock("payload", async (importOriginal) => {
  const actual = await importOriginal<typeof import("payload")>();
  return { ...actual, getPayload: mocks.getPayload };
});

import {
  confirmManualPaymentAfterChange,
  shouldConfirmManualPayment,
} from "./order-payment-confirm";

function fakeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: 1,
    orderNumber: "GP-2026-0001",
    client: 42,
    channel: "site",
    jobStatus: "quote",
    invoiceStatus: "none",
    items: [],
    paymentProvider: "interac",
    paymentStatus: "pending",
    operatorPaymentConfirmed: true,
    totals: { subtotal: 133.5, tax: 17.36, shipping: 0, total: 150.86 },
    updatedAt: "2026-01-01T00:00:00.000Z",
    createdAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  } as Order;
}

function makePayload(existing: Order) {
  const updates: Array<{ data: Record<string, unknown> }> = [];
  const payload = {
    findByID: vi.fn(async () => existing),
    update: vi.fn(async (args: { data: Record<string, unknown> }) => {
      updates.push(args);
      return { ...existing, ...args.data } as Order;
    }),
  };
  return { payload, updates };
}

function runHook(
  doc: Order,
  previousDoc: Order,
  loggerError = vi.fn()
): Promise<unknown> {
  return confirmManualPaymentAfterChange({
    doc,
    previousDoc,
    req: { payload: { logger: { error: loggerError } } },
  } as unknown as Parameters<typeof confirmManualPaymentAfterChange>[0]);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("shouldConfirmManualPayment guard", () => {
  it("fires on the checkbox false -> true transition when the order is unpaid", () => {
    expect(
      shouldConfirmManualPayment(
        {
          operatorPaymentConfirmed: true,
          paymentStatus: "pending",
          paymentProvider: "interac",
        },
        { operatorPaymentConfirmed: false }
      )
    ).toBe(true);
  });

  it("does not fire when the checkbox is already ticked", () => {
    expect(
      shouldConfirmManualPayment(
        {
          operatorPaymentConfirmed: true,
          paymentStatus: "pending",
          paymentProvider: "interac",
        },
        { operatorPaymentConfirmed: true }
      )
    ).toBe(false);
  });

  it("does not fire when the checkbox is unticked or already paid", () => {
    expect(
      shouldConfirmManualPayment(
        {
          operatorPaymentConfirmed: false,
          paymentStatus: "pending",
          paymentProvider: "interac",
        },
        { operatorPaymentConfirmed: false }
      )
    ).toBe(false);
    expect(
      shouldConfirmManualPayment(
        {
          operatorPaymentConfirmed: true,
          paymentStatus: "paid",
          paymentProvider: "interac",
        },
        { operatorPaymentConfirmed: false }
      )
    ).toBe(false);
  });

  it("does not fire for a non-Interac payment provider", () => {
    expect(
      shouldConfirmManualPayment(
        {
          operatorPaymentConfirmed: true,
          paymentStatus: "pending",
          paymentProvider: "stripe",
        },
        { operatorPaymentConfirmed: false }
      )
    ).toBe(false);
    expect(
      shouldConfirmManualPayment(
        {
          operatorPaymentConfirmed: true,
          paymentStatus: "pending",
          paymentProvider: undefined,
        },
        { operatorPaymentConfirmed: false }
      )
    ).toBe(false);
  });
});

describe("confirmManualPaymentAfterChange hook", () => {
  it("marks the order paid through markOrderPaid when the operator ticks the box", async () => {
    const before = fakeOrder({
      operatorPaymentConfirmed: false,
      paymentStatus: "pending",
      paymentProvider: "interac",
    });
    const after = fakeOrder({ operatorPaymentConfirmed: true });
    const { payload, updates } = makePayload(before);
    mocks.getPayload.mockResolvedValue(payload);

    const result = (await runHook(after, before)) as Order;

    expect(updates).toHaveLength(1);
    expect(updates[0].data).toMatchObject({
      jobStatus: "paid",
      paymentProvider: "interac",
      paymentStatus: "paid",
      paymentReference: "GP-2026-0001",
      paymentGross: 150.86,
    });
    expect(result.paymentStatus).toBe("paid");
    expect(result.paidAt).toBeTruthy();
  });

  it("never touches invoiceStatus", async () => {
    const before = fakeOrder({
      operatorPaymentConfirmed: false,
      paymentStatus: "pending",
      invoiceStatus: "none",
    });
    const after = fakeOrder({ operatorPaymentConfirmed: true });
    const { payload, updates } = makePayload(before);
    mocks.getPayload.mockResolvedValue(payload);

    await runHook(after, before);

    expect(updates).toHaveLength(1);
    expect(updates[0].data).not.toHaveProperty("invoiceStatus");
  });

  it("does not mark a non-Interac order paid when the operator ticks the box", async () => {
    const before = fakeOrder({
      operatorPaymentConfirmed: false,
      paymentStatus: "pending",
      paymentProvider: "stripe",
      paymentReference: "cs_test_123",
    });
    const after = fakeOrder({
      operatorPaymentConfirmed: true,
      paymentStatus: "pending",
      paymentProvider: "stripe",
      paymentReference: "cs_test_123",
    });
    const { payload } = makePayload(before);
    mocks.getPayload.mockResolvedValue(payload);

    const result = (await runHook(after, before)) as Order;

    expect(payload.update).not.toHaveBeenCalled();
    expect(result).toBe(after);
  });

  it("is idempotent: an already-paid order is not updated", async () => {
    const before = fakeOrder({
      operatorPaymentConfirmed: false,
      paymentStatus: "paid",
    });
    const after = fakeOrder({
      operatorPaymentConfirmed: true,
      paymentStatus: "paid",
    });
    const { payload } = makePayload(before);
    mocks.getPayload.mockResolvedValue(payload);

    await runHook(after, before);

    expect(payload.update).not.toHaveBeenCalled();
  });

  it("does not recurse when the nested update fires the hook again", async () => {
    const before = fakeOrder({
      operatorPaymentConfirmed: false,
      paymentStatus: "pending",
    });
    const after = fakeOrder({ operatorPaymentConfirmed: true });
    const { payload, updates } = makePayload(before);
    mocks.getPayload.mockResolvedValue(payload);

    const updated = (await runHook(after, before)) as Order;
    // The nested save sees an already-paid order and stops.
    await runHook(updated, updated);

    expect(updates).toHaveLength(1);
  });

  it("does not re-fire when the checkbox is already ticked and the order is unpaid", async () => {
    const before = fakeOrder({
      operatorPaymentConfirmed: true,
      paymentStatus: "pending",
    });
    const after = fakeOrder({
      operatorPaymentConfirmed: true,
      paymentStatus: "pending",
    });
    const { payload } = makePayload(before);
    mocks.getPayload.mockResolvedValue(payload);

    const result = await runHook(after, before);

    expect(payload.update).not.toHaveBeenCalled();
    expect(result).toBe(after);
  });

  it("logs and leaves the order untouched when the payment cannot be recorded", async () => {
    const before = fakeOrder({
      operatorPaymentConfirmed: false,
      paymentStatus: "pending",
    });
    const after = fakeOrder({ operatorPaymentConfirmed: true });
    const { payload } = makePayload(before);
    payload.update.mockRejectedValue(new Error("db down"));
    mocks.getPayload.mockResolvedValue(payload);
    const loggerError = vi.fn();

    const result = await runHook(after, before, loggerError);

    expect(result).toBe(after);
    expect(loggerError).toHaveBeenCalledWith(
      expect.stringContaining("GP-2026-0001")
    );
  });
});
