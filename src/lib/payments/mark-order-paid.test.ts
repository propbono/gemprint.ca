import type { Order } from "@/payload-types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { markOrderPaid } from "./mark-order-paid";

const mocks = vi.hoisted(() => ({
  getPayload: vi.fn(),
  claimOrderPaid: vi.fn(),
}));

vi.mock("payload", async (importOriginal) => {
  const actual = await importOriginal<typeof import("payload")>();
  return { ...actual, getPayload: mocks.getPayload };
});

vi.mock("./claim-order-paid", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./claim-order-paid")>();
  return { ...actual, claimOrderPaid: mocks.claimOrderPaid };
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

/** The persisted row after a winning claim: paid, quote -> paid jobStatus. */
function paidOrderFor(order: Order): Order {
  return {
    ...order,
    jobStatus: order.jobStatus === "quote" ? "paid" : order.jobStatus,
    paymentStatus: "paid",
  } as Order;
}

/**
 * `findByID` returns the given (pre-claim) row first, then the paid row for
 * the winner/loser re-read, matching the real flow: initial read -> claim ->
 * re-read of the persisted state.
 */
function makePayload(order: Order | null) {
  const paid = order ? paidOrderFor(order) : null;
  const findByID = vi.fn().mockResolvedValueOnce(order).mockResolvedValue(paid);
  return { payload: { findByID }, findByID };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.claimOrderPaid.mockResolvedValue({ claimed: true });
});

describe("markOrderPaid", () => {
  it("advances a quote order to paid and records the payment fields", async () => {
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
      fee: 2.9,
      paidAt: "2026-01-02T00:00:00.000Z",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.alreadyPaid).toBe(false);
    expect(result.order.paymentStatus).toBe("paid");
    expect(result.order.jobStatus).toBe("paid");
    expect(mocks.claimOrderPaid).toHaveBeenCalledTimes(1);
    expect(mocks.claimOrderPaid.mock.calls[0][1]).toMatchObject({
      orderId: 1,
      provider: "stripe",
      reference: "pi_123",
      gross: 100,
      fee: 2.9,
      paidAtIso: "2026-01-02T00:00:00.000Z",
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
    expect(mocks.claimOrderPaid).not.toHaveBeenCalled();
  });

  it.each(["refunded", "failed"] as const)(
    "is a no-op for a terminal %s order (non-payable)",
    async (paymentStatus) => {
      const { payload } = makePayload(fakeOrder({ paymentStatus }));
      mocks.getPayload.mockResolvedValue(payload);

      const result = await markOrderPaid(1, {
        provider: "stripe",
        reference: "pi_123",
      });

      expect(result).toMatchObject({
        ok: true,
        alreadyPaid: true,
        order: { paymentStatus },
      });
      expect(mocks.claimOrderPaid).not.toHaveBeenCalled();
    }
  );

  it("returns already-paid before amount reconciliation for a non-matching replay", async () => {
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

    expect(result).toMatchObject({ ok: true, alreadyPaid: true });
    expect(mocks.claimOrderPaid).not.toHaveBeenCalled();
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
    expect(mocks.claimOrderPaid).not.toHaveBeenCalled();
  });

  it("records payment fields on an on-hold order without changing jobStatus", async () => {
    const { payload } = makePayload(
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
    expect(result.order.paymentStatus).toBe("paid");
    expect(result.order.jobStatus).toBe("on_hold");
    expect(mocks.claimOrderPaid).toHaveBeenCalledTimes(1);
    expect(mocks.claimOrderPaid.mock.calls[0][1]).toMatchObject({
      provider: "stripe",
      reference: "pi_123",
      gross: 100,
    });
  });

  it("records payment fields on a cancelled order without reviving it", async () => {
    const { payload } = makePayload(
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
    expect(result.order.paymentStatus).toBe("paid");
    expect(result.order.jobStatus).toBe("cancelled");
    expect(mocks.claimOrderPaid).toHaveBeenCalledTimes(1);
  });

  it("leaves an already-advanced job status untouched", async () => {
    for (const jobStatus of [
      "paid",
      "in_production",
      "shipped",
      "delivered",
    ] as const) {
      const { payload } = makePayload(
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
      expect(result.order.paymentStatus).toBe("paid");
      expect(result.order.jobStatus).toBe(jobStatus);
    }
  });

  it("is idempotent when called twice for the same quote order", async () => {
    let current = fakeOrder({
      jobStatus: "quote",
      totals: { subtotal: 90, tax: 10, shipping: 0, total: 100 },
    });
    const findByID = vi.fn(async () => current);
    const payload = { findByID };
    mocks.getPayload.mockResolvedValue(payload);
    mocks.claimOrderPaid.mockImplementation(async () => {
      current = {
        ...current,
        paymentStatus: "paid",
        jobStatus: "paid",
      } as Order;
      return { claimed: true };
    });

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
    expect(mocks.claimOrderPaid).toHaveBeenCalledTimes(1);
  });

  it("does not touch invoiceStatus", async () => {
    const { payload } = makePayload(
      fakeOrder({ jobStatus: "quote", invoiceStatus: "none" })
    );
    mocks.getPayload.mockResolvedValue(payload);

    const result = await markOrderPaid(1, {
      provider: "stripe",
      reference: "pi_123",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.order.invoiceStatus).toBe("none");
    expect(mocks.claimOrderPaid.mock.calls[0][1]).not.toHaveProperty(
      "invoiceStatus"
    );
  });

  it("returns an error for a missing order", async () => {
    const { payload } = makePayload(null);
    mocks.getPayload.mockResolvedValue(payload);

    const result = await markOrderPaid(404, {
      provider: "stripe",
      reference: "pi_123",
    });

    expect(result).toEqual({ ok: false, error: "order not found" });
    expect(mocks.claimOrderPaid).not.toHaveBeenCalled();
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
    expect(mocks.claimOrderPaid).not.toHaveBeenCalled();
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
    expect(mocks.claimOrderPaid).not.toHaveBeenCalled();
  });

  it("accepts an explicit CAD currency", async () => {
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
      currency: "cad",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.alreadyPaid).toBe(false);
    expect(result.order.paymentStatus).toBe("paid");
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
    expect(mocks.claimOrderPaid).not.toHaveBeenCalled();
  });

  it("returns a typed error when the atomic claim throws", async () => {
    const { payload } = makePayload(
      fakeOrder({
        jobStatus: "quote",
        totals: { subtotal: 90, tax: 10, shipping: 0, total: 100 },
      })
    );
    mocks.getPayload.mockResolvedValue(payload);
    mocks.claimOrderPaid.mockRejectedValue(
      new Error("beforeChange: invalid jobStatus transition")
    );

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
