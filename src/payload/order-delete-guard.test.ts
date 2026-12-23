import { describe, expect, it, vi } from "vitest";
import {
  hasRecordedPayment,
  hasWaveInvoice,
  orderDeleteBlockReason,
  preventDeletingPaidOrInvoicedOrder,
} from "./order-delete-guard";

type OrderShape = Parameters<typeof orderDeleteBlockReason>[0];

function fakeOrder(overrides: Partial<OrderShape> = {}): OrderShape {
  return {
    orderNumber: "GEM-1530",
    paymentStatus: "unpaid",
    paidAt: null,
    invoiceStatus: "none",
    waveInvoiceId: null,
    waveInvoiceNumber: null,
    waveInvoicedAt: null,
    ...overrides,
  };
}

function runDeleteHook(
  order: OrderShape | null,
  findByID = vi.fn(async () => order)
) {
  const req = { payload: { findByID } };
  return {
    findByID,
    promise: preventDeletingPaidOrInvoicedOrder({
      id: 7,
      req,
    } as unknown as Parameters<typeof preventDeletingPaidOrInvoicedOrder>[0]),
  };
}

describe("hasRecordedPayment", () => {
  it("is false for unpaid, pending and failed orders (no money on record)", () => {
    expect(hasRecordedPayment(fakeOrder({ paymentStatus: "unpaid" }))).toBe(
      false
    );
    expect(hasRecordedPayment(fakeOrder({ paymentStatus: "pending" }))).toBe(
      false
    );
    expect(hasRecordedPayment(fakeOrder({ paymentStatus: "failed" }))).toBe(
      false
    );
  });

  it("is true for paid and refunded orders", () => {
    expect(hasRecordedPayment(fakeOrder({ paymentStatus: "paid" }))).toBe(true);
    expect(hasRecordedPayment(fakeOrder({ paymentStatus: "refunded" }))).toBe(
      true
    );
  });

  it("is true when a paid date is recorded even if the status was reset", () => {
    expect(
      hasRecordedPayment(
        fakeOrder({
          paymentStatus: "unpaid",
          paidAt: "2026-01-01T00:00:00.000Z",
        })
      )
    ).toBe(true);
  });
});

describe("hasWaveInvoice", () => {
  it("is false when there is no Wave invoice", () => {
    expect(hasWaveInvoice(fakeOrder())).toBe(false);
  });

  it("is true when a Wave invoice id or number is present", () => {
    expect(hasWaveInvoice(fakeOrder({ waveInvoiceId: "inv_123" }))).toBe(true);
    expect(hasWaveInvoice(fakeOrder({ waveInvoiceNumber: "GEM-1530-1" }))).toBe(
      true
    );
  });

  it("is true when the invoice was timestamped or the status moved off none", () => {
    expect(
      hasWaveInvoice(fakeOrder({ waveInvoicedAt: "2026-01-01T00:00:00.000Z" }))
    ).toBe(true);
    expect(hasWaveInvoice(fakeOrder({ invoiceStatus: "SENT" }))).toBe(true);
    expect(hasWaveInvoice(fakeOrder({ invoiceStatus: "PAID" }))).toBe(true);
    expect(hasWaveInvoice(fakeOrder({ invoiceStatus: "DRAFT" }))).toBe(true);
  });

  it("ignores a blank Wave invoice id", () => {
    expect(hasWaveInvoice(fakeOrder({ waveInvoiceId: "   " }))).toBe(false);
  });
});

describe("orderDeleteBlockReason", () => {
  it("allows deleting an unpaid, un-invoiced order", () => {
    expect(orderDeleteBlockReason(fakeOrder())).toBeNull();
    expect(
      orderDeleteBlockReason(fakeOrder({ paymentStatus: "pending" }))
    ).toBeNull();
    expect(
      orderDeleteBlockReason(fakeOrder({ paymentStatus: "failed" }))
    ).toBeNull();
  });

  it("blocks a paid order with an operator-facing message pointing to cancelled", () => {
    const reason = orderDeleteBlockReason(fakeOrder({ paymentStatus: "paid" }));
    expect(reason).toContain("Order GEM-1530");
    expect(reason).toContain("recorded payment");
    expect(reason).toContain('"cancelled"');
  });

  it("blocks an order that has a Wave invoice", () => {
    const reason = orderDeleteBlockReason(
      fakeOrder({ invoiceStatus: "SENT", waveInvoiceId: "inv_123" })
    );
    expect(reason).toContain("Wave invoice");
    expect(reason).toContain('"cancelled"');
  });

  it("mentions both blockers when the order is paid and invoiced", () => {
    const reason = orderDeleteBlockReason(
      fakeOrder({ paymentStatus: "paid", invoiceStatus: "PAID" })
    );
    expect(reason).toContain("recorded payment");
    expect(reason).toContain("Wave invoice");
  });
});

describe("preventDeletingPaidOrInvoicedOrder", () => {
  it("allows deleting an unpaid, un-invoiced order", async () => {
    const { findByID, promise } = runDeleteHook(fakeOrder());
    await expect(promise).resolves.toBeUndefined();
    expect(findByID).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: "orders",
        id: 7,
        depth: 0,
        overrideAccess: true,
        disableErrors: true,
      })
    );
  });

  it("refuses to delete a paid order with a clear 400 error", async () => {
    const { promise } = runDeleteHook(fakeOrder({ paymentStatus: "paid" }));
    await expect(promise).rejects.toMatchObject({
      name: "APIError",
      status: 400,
      message: expect.stringContaining("Order GEM-1530 cannot be deleted"),
    });
    await expect(promise).rejects.toThrow(/Set the job status to "cancelled"/);
  });

  it("refuses to delete an order with a Wave invoice", async () => {
    const { promise } = runDeleteHook(
      fakeOrder({
        paymentStatus: "unpaid",
        invoiceStatus: "UNPAID",
        waveInvoiceId: "inv_abc",
      })
    );
    await expect(promise).rejects.toThrow(/cannot be deleted/);
    await expect(promise).rejects.toThrow(/Wave invoice/);
  });

  it("refuses to delete a pending-payment order that already has an invoice", async () => {
    const { promise } = runDeleteHook(
      fakeOrder({ paymentStatus: "pending", invoiceStatus: "SENT" })
    );
    await expect(promise).rejects.toThrow(/Wave invoice/);
  });

  it("does not throw when the order no longer exists", async () => {
    const { promise } = runDeleteHook(null);
    await expect(promise).resolves.toBeUndefined();
  });

  it("propagates a genuine findByID error instead of failing open", async () => {
    const readError = new Error("database unavailable");
    const { promise } = runDeleteHook(
      null,
      vi.fn(async () => {
        throw readError;
      })
    );
    await expect(promise).rejects.toBe(readError);
  });
});
