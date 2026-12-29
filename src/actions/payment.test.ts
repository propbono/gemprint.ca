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
  sessionsCreate: vi.fn(),
  sessionsExpire: vi.fn(),
  sessionsRetrieve: vi.fn(),
  couponsCreate: vi.fn(),
  Stripe: vi.fn(),
}));

vi.mock("stripe", () => ({ default: mocks.Stripe }));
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

describe("startPayment with the Stripe rail", () => {
  it("passes each item's design fee to the provider so the session reconciles to the order total", async () => {
    process.env.STRIPE_SECRET_KEY = "sk_test_123";
    // Vitest constructs this mock with `new`, so use a regular function.
    mocks.Stripe.mockImplementation(function MockStripe() {
      return {
        checkout: {
          sessions: {
            create: mocks.sessionsCreate,
            expire: mocks.sessionsExpire,
            retrieve: mocks.sessionsRetrieve,
          },
        },
        coupons: { create: mocks.couponsCreate },
      };
    });
    mocks.sessionsCreate.mockResolvedValue({
      id: "cs_123",
      url: "https://checkout.stripe.com/pay/cs_123",
    });
    mocks.getMyOrder.mockResolvedValue(
      fakeOrder({
        totals: { subtotal: 45, tax: 8.45, shipping: 20, total: 73.45 },
        items: [
          {
            product: { name: "Business Cards" },
            quantity: 250,
            options: { labels: ["3.5 x 2", "Front and Back"] },
            unitPrice: 0.08,
            lineTotal: 20,
            designFee: 25,
          },
        ],
      })
    );

    const result = await startPayment({ orderId: 1, providerId: "stripe" });

    expect(result).toEqual({
      ok: true,
      redirectTo: "https://checkout.stripe.com/pay/cs_123",
    });
    const [params] = mocks.sessionsCreate.mock.calls[0];
    const names = params.line_items.map(
      (item: { price_data: { product_data: { name: string } } }) =>
        item.price_data.product_data.name
    );
    expect(names).toEqual([
      "Business Cards · 3.5 x 2 · Front and Back",
      "Design service",
      "Delivery",
      "HST (13%)",
    ]);
    const designLine = params.line_items.find(
      (item: { price_data: { product_data: { name: string } } }) =>
        item.price_data.product_data.name === "Design service"
    );
    expect(designLine.quantity).toBe(1);
    expect(designLine.price_data.unit_amount).toBe(2500);
    const lineTotal = params.line_items.reduce(
      (acc: number, item: { price_data: { unit_amount: number } }) =>
        acc + item.price_data.unit_amount,
      0
    );
    expect(lineTotal).toBe(7345);
    expect(lineTotal).toBe(Math.round(73.45 * 100));
  });

  it("maps a missing design fee to zero so an order without design service still reconciles", async () => {
    process.env.STRIPE_SECRET_KEY = "sk_test_123";
    mocks.Stripe.mockImplementation(function MockStripe() {
      return {
        checkout: {
          sessions: {
            create: mocks.sessionsCreate,
            expire: mocks.sessionsExpire,
            retrieve: mocks.sessionsRetrieve,
          },
        },
        coupons: { create: mocks.couponsCreate },
      };
    });
    mocks.sessionsCreate.mockResolvedValue({
      id: "cs_456",
      url: "https://checkout.stripe.com/pay/cs_456",
    });
    mocks.getMyOrder.mockResolvedValue(
      fakeOrder({
        totals: { subtotal: 20, tax: 5.2, shipping: 20, total: 45.2 },
        items: [
          {
            product: { name: "Business Cards" },
            quantity: 250,
            options: { labels: ["3.5 x 2"] },
            unitPrice: 0.08,
            lineTotal: 20,
          },
        ],
      })
    );

    const result = await startPayment({ orderId: 1, providerId: "stripe" });

    expect(result).toEqual({
      ok: true,
      redirectTo: "https://checkout.stripe.com/pay/cs_456",
    });
    const [params] = mocks.sessionsCreate.mock.calls[0];
    const names = params.line_items.map(
      (item: { price_data: { product_data: { name: string } } }) =>
        item.price_data.product_data.name
    );
    expect(names).not.toContain("Design service");
    const lineTotal = params.line_items.reduce(
      (acc: number, item: { price_data: { unit_amount: number } }) =>
        acc + item.price_data.unit_amount,
      0
    );
    expect(lineTotal).toBe(Math.round(45.2 * 100));
  });
});
