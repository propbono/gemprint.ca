/**
 * Trigger wiring: the payment receipt is sent only on the real unpaid -> paid
 * transition, with the provider-derived method label, and an email failure
 * never fails the payment confirmation.
 */
import type { Order } from "@/payload-types";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getPayload: vi.fn(),
  sendPaymentReceipt: vi.fn(),
  recordWavePaymentForOrder: vi.fn(),
  claimOrderPaid: vi.fn(),
}));

vi.mock("payload", async (importOriginal) => {
  const actual = await importOriginal<typeof import("payload")>();
  return { ...actual, getPayload: mocks.getPayload };
});
vi.mock("@/lib/emails", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/emails")>();
  return { ...actual, sendPaymentReceipt: mocks.sendPaymentReceipt };
});
vi.mock("@/lib/wave/service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/wave/service")>();
  return {
    ...actual,
    recordWavePaymentForOrder: mocks.recordWavePaymentForOrder,
  };
});
vi.mock("./claim-order-paid", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./claim-order-paid")>();
  return { ...actual, claimOrderPaid: mocks.claimOrderPaid };
});

import { markOrderPaid } from "./mark-order-paid";

function fakeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: 1530,
    orderNumber: "GEM-1530",
    client: 42,
    channel: "site",
    jobStatus: "quote",
    invoiceStatus: "none",
    paymentStatus: "unpaid",
    items: [],
    totals: { subtotal: 100, tax: 15.6, shipping: 20, total: 135.6 },
    updatedAt: "2026-12-22T00:00:00.000Z",
    createdAt: "2026-12-22T00:00:00.000Z",
    ...overrides,
  } as Order;
}

function paidOrderFor(order: Order): Order {
  return {
    ...order,
    jobStatus: order.jobStatus === "quote" ? "paid" : order.jobStatus,
    paymentStatus: "paid",
  } as Order;
}

/** Initial read returns the pre-claim row; the re-read returns the paid row. */
function makePayload(order: Order) {
  const paid = paidOrderFor(order);
  const findByID = vi.fn().mockResolvedValueOnce(order).mockResolvedValue(paid);
  return { payload: { findByID }, findByID };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.sendPaymentReceipt.mockResolvedValue({ status: "sent" });
  mocks.recordWavePaymentForOrder.mockResolvedValue({ ok: true });
  mocks.claimOrderPaid.mockResolvedValue({ claimed: true });
});

describe("markOrderPaid payment-receipt trigger", () => {
  it("sends one receipt on the real transition with the Interac label", async () => {
    const { payload } = makePayload(fakeOrder());
    mocks.getPayload.mockResolvedValue(payload);

    const result = await markOrderPaid(1530, {
      provider: "interac",
      reference: "GEM-1530",
      gross: 135.6,
    });

    expect(result).toMatchObject({ ok: true, alreadyPaid: false });
    expect(mocks.sendPaymentReceipt).toHaveBeenCalledTimes(1);
    expect(mocks.sendPaymentReceipt).toHaveBeenCalledWith(
      payload,
      expect.objectContaining({ id: 1530, paymentStatus: "paid" }),
      { methodLabel: "Interac e-Transfer" }
    );
  });

  it("labels a PayPal payment as PayPal", async () => {
    const { payload } = makePayload(fakeOrder());
    mocks.getPayload.mockResolvedValue(payload);

    const result = await markOrderPaid(1530, {
      provider: "paypal",
      reference: "CAP-1",
      gross: 135.6,
      currency: "cad",
    });

    expect(result).toMatchObject({ ok: true, alreadyPaid: false });
    expect(mocks.sendPaymentReceipt).toHaveBeenCalledWith(
      payload,
      expect.objectContaining({ id: 1530, paymentStatus: "paid" }),
      { methodLabel: "PayPal" }
    );
  });

  it("labels a Stripe payment as Credit card", async () => {
    const { payload } = makePayload(fakeOrder());
    mocks.getPayload.mockResolvedValue(payload);

    await markOrderPaid(1530, {
      provider: "stripe",
      reference: "pi_123",
      gross: 135.6,
    });

    expect(mocks.sendPaymentReceipt.mock.calls[0][2]).toEqual({
      methodLabel: "Credit card",
    });
  });

  it("sends nothing for an already-paid order (idempotent repeat)", async () => {
    const { payload } = makePayload(
      fakeOrder({ paymentStatus: "paid", jobStatus: "paid" })
    );
    mocks.getPayload.mockResolvedValue(payload);

    const result = await markOrderPaid(1530, {
      provider: "interac",
      reference: "GEM-1530",
      gross: 135.6,
    });

    expect(result).toMatchObject({ ok: true, alreadyPaid: true });
    expect(mocks.sendPaymentReceipt).not.toHaveBeenCalled();
    expect(mocks.claimOrderPaid).not.toHaveBeenCalled();
  });

  it.each(["refunded", "failed"] as const)(
    "sends nothing and records no Wave payment for a terminal %s order",
    async (paymentStatus) => {
      const { payload } = makePayload(
        fakeOrder({ paymentStatus, jobStatus: "paid", waveInvoiceId: "wave-1" })
      );
      mocks.getPayload.mockResolvedValue(payload);

      const result = await markOrderPaid(1530, {
        provider: "interac",
        reference: "GEM-1530",
        gross: 135.6,
      });

      expect(result).toMatchObject({
        ok: true,
        alreadyPaid: true,
        order: { paymentStatus },
      });
      expect(mocks.sendPaymentReceipt).not.toHaveBeenCalled();
      expect(mocks.recordWavePaymentForOrder).not.toHaveBeenCalled();
      expect(mocks.claimOrderPaid).not.toHaveBeenCalled();
    }
  );

  it("never fails the paid confirmation when the email notifier rejects", async () => {
    const { payload } = makePayload(fakeOrder());
    mocks.getPayload.mockResolvedValue(payload);
    mocks.sendPaymentReceipt.mockRejectedValueOnce(new Error("email down"));

    const result = await markOrderPaid(1530, {
      provider: "interac",
      reference: "GEM-1530",
      gross: 135.6,
    });

    expect(result).toMatchObject({ ok: true, alreadyPaid: false });
    expect(mocks.claimOrderPaid).toHaveBeenCalledTimes(1);
  });

  it("respects the skipOrderEmails escape hatch", async () => {
    const { payload } = makePayload(fakeOrder());
    mocks.getPayload.mockResolvedValue(payload);

    const result = await markOrderPaid(1530, {
      provider: "interac",
      reference: "GEM-1530",
      gross: 135.6,
      skipOrderEmails: true,
    });

    expect(result).toMatchObject({ ok: true, alreadyPaid: false });
    expect(mocks.sendPaymentReceipt).not.toHaveBeenCalled();
  });

  it("sends nothing when the payment is rejected", async () => {
    const { payload } = makePayload(fakeOrder());
    mocks.getPayload.mockResolvedValue(payload);

    const result = await markOrderPaid(1530, {
      provider: "interac",
      reference: "GEM-1530",
      gross: 1,
    });

    expect(result.ok).toBe(false);
    expect(mocks.sendPaymentReceipt).not.toHaveBeenCalled();
    expect(mocks.claimOrderPaid).not.toHaveBeenCalled();
  });

  it("only the winning caller sends the receipt and records the Wave payment", async () => {
    const unpaid = fakeOrder({ waveInvoiceId: "wave-1" });
    const paid = paidOrderFor(unpaid);

    // Deterministic race: both callers read the order as unpaid, then the
    // first claim wins and the second loses.
    const payload = {
      findByID: vi
        .fn()
        .mockResolvedValueOnce(unpaid) // winner initial read
        .mockResolvedValueOnce(paid) // winner re-read
        .mockResolvedValueOnce(unpaid) // loser initial read (stale)
        .mockResolvedValueOnce(paid), // loser re-read
    };
    mocks.getPayload.mockResolvedValue(payload);

    mocks.claimOrderPaid
      .mockResolvedValueOnce({ claimed: true })
      .mockResolvedValueOnce({ claimed: false });

    const winner = await markOrderPaid(1530, {
      provider: "interac",
      reference: "GEM-1530",
      gross: 135.6,
    });
    const loser = await markOrderPaid(1530, {
      provider: "interac",
      reference: "GEM-1530",
      gross: 135.6,
    });

    expect(winner).toMatchObject({ ok: true, alreadyPaid: false });
    expect(loser).toMatchObject({ ok: true, alreadyPaid: true });
    expect(mocks.claimOrderPaid).toHaveBeenCalledTimes(2);
    expect(mocks.sendPaymentReceipt).toHaveBeenCalledTimes(1);
    expect(mocks.recordWavePaymentForOrder).toHaveBeenCalledTimes(1);
  });
});
