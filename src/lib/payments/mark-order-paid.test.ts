import type { Order } from "@/payload-types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { markOrderPaid } from "./mark-order-paid";

const mocks = vi.hoisted(() => ({ getPayload: vi.fn() }));

vi.mock("payload", async (importOriginal) => {
  const actual = await importOriginal<typeof import("payload")>();
  return { ...actual, getPayload: mocks.getPayload };
});

function fakeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: 1,
    orderNumber: "GEM-1530",
    client: 42,
    channel: "site",
    jobStatus: "quote",
    invoiceStatus: "none",
    items: [],
    paymentStatus: "unpaid",
    updatedAt: "2026-01-01T00:00:00.000Z",
    createdAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  } as Order;
}

function makePayload(order: Order | null) {
  const calls = { update: [] as Array<{ data: Record<string, unknown> }> };
  const payload = {
    findByID: vi.fn(async () => order),
    update: vi.fn(async (args: { data: Record<string, unknown> }) => {
      calls.update.push(args);
      return { ...(order ?? fakeOrder()), ...args.data } as Order;
    }),
  };
  return { payload, calls };
}

describe("markOrderPaid", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("advances a quote order to paid and records the payment fields", async () => {
    const { payload, calls } = makePayload(
      fakeOrder({
        jobStatus: "quote",
        totals: { subtotal: 90, tax: 10, shipping: 0, total: 100 },
      })
    );
    mocks.getPayload.mockResolvedValue(payload);

    const result = await markOrderPaid(1, {
      provider: "stripe",
      reference: "pi_123",
      gross: 100,
      fee: 2.9,
      paidAt: "2026-01-02T00:00:00.000Z",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.alreadyPaid).toBe(false);
    expect(payload.update).toHaveBeenCalledTimes(1);
    expect(calls.update[0].data).toMatchObject({
      jobStatus: "paid",
      paymentProvider: "stripe",
      paymentStatus: "paid",
      paymentReference: "pi_123",
      paymentGross: 100,
      paymentFee: 2.9,
      paidAt: "2026-01-02T00:00:00.000Z",
    });
  });

  it("is a no-op for an already-paid order", async () => {
    const { payload } = makePayload(
      fakeOrder({ jobStatus: "paid", paymentStatus: "paid" })
    );
    mocks.getPayload.mockResolvedValue(payload);

    const result = await markOrderPaid(1, {
      provider: "stripe",
      reference: "pi_123",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.alreadyPaid).toBe(true);
    expect(payload.update).not.toHaveBeenCalled();
  });

  it("reconciles gross before the already-paid short-circuit", async () => {
    const { payload } = makePayload(
      fakeOrder({
        jobStatus: "paid",
        paymentStatus: "paid",
        totals: { subtotal: 90, tax: 10, shipping: 0, total: 100 },
      })
    );
    mocks.getPayload.mockResolvedValue(payload);

    const result = await markOrderPaid(1, {
      provider: "stripe",
      reference: "pi_456",
      gross: 99.99,
    });

    expect(result).toEqual({
      ok: false,
      error: "payment amount does not match order total",
    });
    expect(payload.update).not.toHaveBeenCalled();
  });

  it("flags a matching duplicate payment as already paid", async () => {
    const { payload } = makePayload(
      fakeOrder({
        jobStatus: "paid",
        paymentStatus: "paid",
        totals: { subtotal: 90, tax: 10, shipping: 0, total: 100 },
      })
    );
    mocks.getPayload.mockResolvedValue(payload);

    const result = await markOrderPaid(1, {
      provider: "stripe",
      reference: "pi_456",
      gross: 100,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.alreadyPaid).toBe(true);
    expect(payload.update).not.toHaveBeenCalled();
  });

  it("records payment fields on an on-hold order without changing jobStatus", async () => {
    const { payload, calls } = makePayload(
      fakeOrder({
        jobStatus: "on_hold",
        statusBeforeHold: "quote",
        totals: { subtotal: 90, tax: 10, shipping: 0, total: 100 },
      })
    );
    mocks.getPayload.mockResolvedValue(payload);

    const result = await markOrderPaid(1, {
      provider: "stripe",
      reference: "pi_123",
      gross: 100,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.alreadyPaid).toBe(false);
    expect(payload.update).toHaveBeenCalledTimes(1);
    expect(calls.update[0].data).toMatchObject({
      paymentProvider: "stripe",
      paymentStatus: "paid",
      paymentReference: "pi_123",
      paymentGross: 100,
    });
    expect(calls.update[0].data).not.toHaveProperty("jobStatus");
  });

  it("records payment fields on a cancelled order without reviving it", async () => {
    const { payload, calls } = makePayload(
      fakeOrder({
        jobStatus: "cancelled",
        totals: { subtotal: 90, tax: 10, shipping: 0, total: 100 },
      })
    );
    mocks.getPayload.mockResolvedValue(payload);

    const result = await markOrderPaid(1, {
      provider: "stripe",
      reference: "pi_123",
      gross: 100,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.alreadyPaid).toBe(false);
    expect(payload.update).toHaveBeenCalledTimes(1);
    expect(calls.update[0].data).toMatchObject({ paymentStatus: "paid" });
    expect(calls.update[0].data).not.toHaveProperty("jobStatus");
  });

  it("leaves an already-advanced job status untouched", async () => {
    for (const jobStatus of [
      "paid",
      "in_production",
      "shipped",
      "delivered",
    ] as const) {
      const { payload, calls } = makePayload(
        fakeOrder({
          jobStatus,
          totals: { subtotal: 90, tax: 10, shipping: 0, total: 100 },
        })
      );
      mocks.getPayload.mockResolvedValue(payload);

      const result = await markOrderPaid(1, {
        provider: "stripe",
        reference: "pi_123",
        gross: 100,
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.alreadyPaid).toBe(false);
      expect(calls.update[0].data).toMatchObject({ paymentStatus: "paid" });
      expect(calls.update[0].data).not.toHaveProperty("jobStatus");
    }
  });

  it("is idempotent when called twice for the same quote order", async () => {
    let current = fakeOrder({
      jobStatus: "quote",
      totals: { subtotal: 90, tax: 10, shipping: 0, total: 100 },
    });
    const update = vi.fn(async (args: { data: Record<string, unknown> }) => {
      current = { ...current, ...args.data } as Order;
      return current;
    });
    const payload = {
      findByID: vi.fn(async () => current),
      update,
    };
    mocks.getPayload.mockResolvedValue(payload);

    const first = await markOrderPaid(1, {
      provider: "stripe",
      reference: "pi_123",
      gross: 100,
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.alreadyPaid).toBe(false);

    const second = await markOrderPaid(1, {
      provider: "stripe",
      reference: "pi_123",
      gross: 100,
    });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.alreadyPaid).toBe(true);
    expect(update).toHaveBeenCalledTimes(1);
  });

  it("does not touch invoiceStatus", async () => {
    const { payload, calls } = makePayload(fakeOrder({ jobStatus: "quote" }));
    mocks.getPayload.mockResolvedValue(payload);

    await markOrderPaid(1, { provider: "stripe", reference: "pi_123" });

    expect(calls.update[0].data).not.toHaveProperty("invoiceStatus");
  });

  it("returns an error for a missing order", async () => {
    const { payload } = makePayload(null);
    mocks.getPayload.mockResolvedValue(payload);

    const result = await markOrderPaid(404, {
      provider: "stripe",
      reference: "pi_123",
    });

    expect(result).toEqual({ ok: false, error: "order not found" });
    expect(payload.update).not.toHaveBeenCalled();
  });

  it("rejects a payment whose gross does not match the order total", async () => {
    const { payload } = makePayload(
      fakeOrder({
        jobStatus: "quote",
        totals: { subtotal: 90, tax: 10, shipping: 0, total: 100 },
      })
    );
    mocks.getPayload.mockResolvedValue(payload);

    const result = await markOrderPaid(1, {
      provider: "stripe",
      reference: "pi_123",
      gross: 99.99,
    });

    expect(result).toEqual({
      ok: false,
      error: "payment amount does not match order total",
    });
    expect(payload.update).not.toHaveBeenCalled();
  });

  it("rejects a payment whose currency is not CAD", async () => {
    const { payload } = makePayload(
      fakeOrder({
        jobStatus: "quote",
        totals: { subtotal: 90, tax: 10, shipping: 0, total: 100 },
      })
    );
    mocks.getPayload.mockResolvedValue(payload);

    const result = await markOrderPaid(1, {
      provider: "stripe",
      reference: "pi_123",
      gross: 100,
      currency: "usd",
    });

    expect(result).toEqual({
      ok: false,
      error: "payment currency does not match order currency",
    });
    expect(payload.update).not.toHaveBeenCalled();
  });

  it("accepts an explicit CAD currency", async () => {
    const { payload, calls } = makePayload(
      fakeOrder({
        jobStatus: "quote",
        totals: { subtotal: 90, tax: 10, shipping: 0, total: 100 },
      })
    );
    mocks.getPayload.mockResolvedValue(payload);

    const result = await markOrderPaid(1, {
      provider: "stripe",
      reference: "pi_123",
      gross: 100,
      currency: "cad",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.alreadyPaid).toBe(false);
    expect(calls.update[0].data).toMatchObject({ paymentStatus: "paid" });
  });

  it("rejects a payment when the order total is unavailable", async () => {
    const { payload } = makePayload(fakeOrder({ jobStatus: "quote" }));
    mocks.getPayload.mockResolvedValue(payload);

    const result = await markOrderPaid(1, {
      provider: "stripe",
      reference: "pi_123",
      gross: 100,
    });

    expect(result).toEqual({
      ok: false,
      error: "order total is missing; cannot reconcile payment",
    });
    expect(payload.update).not.toHaveBeenCalled();
  });

  it("returns a typed error when the order update throws", async () => {
    const { payload } = makePayload(
      fakeOrder({
        jobStatus: "quote",
        totals: { subtotal: 90, tax: 10, shipping: 0, total: 100 },
      })
    );
    payload.update.mockImplementation(async () => {
      throw new Error("beforeChange: invalid jobStatus transition");
    });
    mocks.getPayload.mockResolvedValue(payload);

    const result = await markOrderPaid(1, {
      provider: "stripe",
      reference: "pi_123",
      gross: 100,
    });

    expect(result).toEqual({
      ok: false,
      error: "beforeChange: invalid jobStatus transition",
    });
  });
});
