/**
 * Trigger wiring: a successful site-order checkout sends exactly one order
 * confirmation, and an email failure can never fail the checkout.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getPayload: vi.fn(),
  getCurrentCustomer: vi.fn(),
  getPricing: vi.fn(),
  quoteStorefrontLine: vi.fn(),
  sendOrderConfirmation: vi.fn(),
}));

vi.mock("payload", async (importOriginal) => {
  const actual = await importOriginal<typeof import("payload")>();
  return { ...actual, getPayload: mocks.getPayload };
});
vi.mock("@/lib/customer-auth", () => ({
  getCurrentCustomer: mocks.getCurrentCustomer,
}));
vi.mock("@/lib/payload-data", () => ({ getPricing: mocks.getPricing }));
vi.mock("@/lib/order-pricing", () => ({
  quoteStorefrontLine: mocks.quoteStorefrontLine,
}));
vi.mock("@/lib/emails", () => ({
  sendOrderConfirmation: mocks.sendOrderConfirmation,
}));

import { placeOrder } from "./checkout";

const SIGNED_IN_CUSTOMER = {
  id: 10,
  name: "Jane Doe",
  email: "jane@example.com",
  phone: "416-555-1234",
  client: 42,
  emailVerified: true,
};

const VALID_PAYLOAD = {
  lines: [
    {
      productId: 1,
      variantId: "2",
      optionIds: [1],
      quantity: 250,
      artworkEmailRequired: true,
      notes: "",
    },
  ],
  contact: {
    name: "Jane Doe",
    email: "jane@example.com",
    phone: "416-555-1234",
  },
  shippingAddress: {
    recipient: "Jane Doe",
    line1: "315 Lambertlodge Ave",
    city: "Toronto",
    province: "ON",
    postalCode: "M6G 3Y9",
    country: "Canada",
  },
};

function makePayload() {
  return {
    create: vi.fn(
      async (args: { collection: string; data: Record<string, unknown> }) => {
        if (args.collection === "orders") {
          return { id: 999, orderNumber: args.data.orderNumber as string };
        }
        return { id: 1 };
      }
    ),
    update: vi.fn(async () => ({ id: 1 })),
    find: vi.fn(async () => ({ docs: [] })),
    findByID: vi.fn(async () => null),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getCurrentCustomer.mockResolvedValue(SIGNED_IN_CUSTOMER);
  mocks.getPricing.mockResolvedValue({
    shippingFlatRateGTA: 20,
    shippingFlatRateOntario: 25,
    shippingFlatRateOutsideOntario: 75,
    freeShippingThreshold: 250,
  });
  mocks.quoteStorefrontLine.mockResolvedValue({
    ok: true,
    product: { id: 1, name: "Business Cards", shippingSurcharge: 0 },
    unitPrice: 100,
    designFee: 25,
    currency: "CAD",
    fullOptionIds: [1],
    optionLabels: ["Silk"],
  });
  mocks.sendOrderConfirmation.mockResolvedValue({ status: "sent" });
});

describe("checkout order-confirmation trigger", () => {
  it("sends one confirmation for a site order after it is created", async () => {
    const payload = makePayload();
    mocks.getPayload.mockResolvedValue(payload);

    const result = await placeOrder(VALID_PAYLOAD);

    expect(result).toMatchObject({
      ok: true,
      orderId: 999,
      orderNumber: "GEM-1530",
    });
    expect(mocks.sendOrderConfirmation).toHaveBeenCalledTimes(1);
    expect(mocks.sendOrderConfirmation).toHaveBeenCalledWith(
      payload,
      expect.objectContaining({
        id: 999,
        orderNumber: "GEM-1530",
        channel: "site",
        paymentStatus: "unpaid",
      })
    );
  });

  it("never fails checkout when the email notifier rejects", async () => {
    const payload = makePayload();
    mocks.getPayload.mockResolvedValue(payload);
    mocks.sendOrderConfirmation.mockRejectedValueOnce(new Error("email down"));

    const result = await placeOrder(VALID_PAYLOAD);
    expect(result).toMatchObject({
      ok: true,
      orderId: 999,
      orderNumber: "GEM-1530",
    });
    expect(mocks.sendOrderConfirmation).toHaveBeenCalledTimes(1);
  });

  it("does not attempt an email when the order was never created", async () => {
    const payload = makePayload();
    mocks.getPayload.mockResolvedValue(payload);

    const result = await placeOrder({ ...VALID_PAYLOAD, lines: [] });
    expect(result.ok).toBe(false);
    expect(mocks.sendOrderConfirmation).not.toHaveBeenCalled();
  });
});
