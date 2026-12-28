import {
  type FakeOrdersPool,
  createFakeOrdersPool,
} from "@/lib/payments/providers/pending-write.testkit";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getCurrentCustomer: vi.fn(),
  getMyOrder: vi.fn(),
  update: vi.fn(),
  getPayload: vi.fn(),
}));

vi.mock("payload", async (importOriginal) => {
  const actual = await importOriginal<typeof import("payload")>();
  return { ...actual, getPayload: mocks.getPayload };
});
vi.mock("@/lib/customer-auth", () => ({
  getCurrentCustomer: mocks.getCurrentCustomer,
  getMyOrder: mocks.getMyOrder,
}));

import { startPayment } from "./payment";

const CUSTOMER = { id: 10, name: "Jane Doe", email: "jane@example.com" };

function fakeOrder(overrides: Record<string, unknown> = {}) {
  return {
    id: 1,
    orderNumber: "GP-2026-0001",
    paymentStatus: "unpaid",
    paymentProvider: null,
    totals: { subtotal: 133.5, tax: 17.36, shipping: 0, total: 150.86 },
    items: [],
    ...overrides,
  };
}

let fakeOrders: FakeOrdersPool;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getCurrentCustomer.mockResolvedValue(CUSTOMER);
  fakeOrders = createFakeOrdersPool([{ id: 1, paymentStatus: "unpaid" }]);
  mocks.getPayload.mockResolvedValue({
    update: mocks.update,
    db: { pool: fakeOrders.pool },
  });
  mocks.update.mockResolvedValue({});
  process.env.STRIPE_SECRET_KEY = "";
  process.env.INTERAC_ETRANSFER_ENABLED = "";
});

describe("startPayment with the Interac e-Transfer rail", () => {
  it("records the rail as pending and sends the customer to the confirmation page", async () => {
    mocks.getMyOrder.mockResolvedValue(fakeOrder());

    const result = await startPayment({
      orderId: 1,
      providerId: "interac",
    });

    expect(fakeOrders.rows.get(1)).toMatchObject({
      paymentStatus: "pending",
      paymentProvider: "interac",
    });
    expect(mocks.update).not.toHaveBeenCalled();
    expect(result).toEqual({
      ok: true,
      redirectTo: "/checkout/confirmation?order=GP-2026-0001",
    });
  });

  it("refuses to restart payment for an order that is already paid", async () => {
    mocks.getMyOrder.mockResolvedValue(fakeOrder({ paymentStatus: "paid" }));

    const result = await startPayment({
      orderId: 1,
      providerId: "interac",
    });

    expect(result).toEqual({
      ok: false,
      error: "This order has already been paid.",
    });
    expect(mocks.update).not.toHaveBeenCalled();
    expect(fakeOrders.queries).toHaveLength(0);
  });

  it("fails cleanly when the order turned out to be paid between the read and the pending write", async () => {
    // The read in `startPayment` saw an unpaid order; the order was paid before
    // the provider's conditional pending write ran, so that write loses.
    mocks.getMyOrder.mockResolvedValue(fakeOrder());
    fakeOrders = createFakeOrdersPool([
      {
        id: 1,
        paymentStatus: "paid",
        paymentProvider: "interac",
        paymentReference: "pi_paid",
      },
    ]);
    mocks.getPayload.mockResolvedValue({
      update: mocks.update,
      db: { pool: fakeOrders.pool },
    });

    const result = await startPayment({
      orderId: 1,
      providerId: "interac",
    });

    expect(result).toEqual({
      ok: false,
      error: "We could not set up your Interac e-Transfer — please try again.",
    });
    expect(fakeOrders.rows.get(1)).toMatchObject({
      paymentStatus: "paid",
      paymentReference: "pi_paid",
    });
  });

  it("refuses to start payment for an order whose payment failed", async () => {
    mocks.getMyOrder.mockResolvedValue(fakeOrder({ paymentStatus: "failed" }));

    const result = await startPayment({
      orderId: 1,
      providerId: "interac",
    });

    expect(result).toEqual({
      ok: false,
      error:
        "This order's payment failed — please contact us at orders@gemprint.ca to arrange payment.",
    });
    expect(fakeOrders.queries).toHaveLength(0);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("refuses when the Interac rail is switched off", async () => {
    process.env.INTERAC_ETRANSFER_ENABLED = "false";
    mocks.getMyOrder.mockResolvedValue(fakeOrder());

    const result = await startPayment({
      orderId: 1,
      providerId: "interac",
    });

    expect(result).toEqual({
      ok: false,
      error: "That payment method is unavailable.",
    });
  });
});
