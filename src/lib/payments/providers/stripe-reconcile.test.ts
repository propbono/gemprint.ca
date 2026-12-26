import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reconcileStripeCheckoutSession } from "./stripe-reconcile";

const mocks = vi.hoisted(() => ({
  Stripe: vi.fn(),
  retrieve: vi.fn(),
  markOrderPaid: vi.fn(),
}));

vi.mock("stripe", () => ({ default: mocks.Stripe }));

// Vitest 5 constructs mock implementations with `new`, so this must be a
// regular function (not an arrow) to satisfy `new Stripe(...)`.
function mockStripeConstructor() {
  return {
    checkout: { sessions: { retrieve: mocks.retrieve } },
  };
}
vi.mock("../mark-order-paid", () => ({
  markOrderPaid: mocks.markOrderPaid,
}));

const ORDER = {
  id: 3,
  totals: { subtotal: 31, tax: 6.63, shipping: 20, total: 57.63 },
};

function makeSession(overrides: Record<string, unknown> = {}) {
  return {
    id: "cs_test_1",
    object: "checkout.session",
    status: "complete",
    payment_status: "paid",
    amount_total: 5763,
    currency: "cad",
    payment_intent: "pi_test_1",
    metadata: {
      orderId: "3",
      orderNumber: "GEM-1531",
      brand: "gemprint",
    },
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_123");
  mocks.Stripe.mockImplementation(mockStripeConstructor);
  mocks.retrieve.mockResolvedValue(makeSession());
  mocks.markOrderPaid.mockResolvedValue({
    ok: true,
    order: { id: 3 },
    alreadyPaid: false,
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("reconcileStripeCheckoutSession", () => {
  it("marks the order paid when a paid session matches order, currency and amount", async () => {
    const result = await reconcileStripeCheckoutSession(ORDER, "cs_test_1");

    expect(result).toBe("paid");
    expect(mocks.retrieve).toHaveBeenCalledWith("cs_test_1");
    expect(mocks.markOrderPaid).toHaveBeenCalledWith(3, {
      provider: "stripe",
      reference: "pi_test_1",
      gross: 57.63,
      currency: "cad",
    });
  });

  it("falls back to the session id when payment_intent is absent", async () => {
    mocks.retrieve.mockResolvedValue(makeSession({ payment_intent: null }));

    const result = await reconcileStripeCheckoutSession(ORDER, "cs_test_1");

    expect(result).toBe("paid");
    expect(mocks.markOrderPaid).toHaveBeenCalledWith(
      3,
      expect.objectContaining({ reference: "cs_test_1" })
    );
  });

  it("does not change the order when the amount does not match", async () => {
    // The double-HST charge: $65.12 against a $57.63 order.
    mocks.retrieve.mockResolvedValue(makeSession({ amount_total: 6512 }));

    const result = await reconcileStripeCheckoutSession(ORDER, "cs_test_1");

    expect(result).toBe("pending");
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
  });

  it("does not change the order when the metadata order id mismatches", async () => {
    mocks.retrieve.mockResolvedValue(
      makeSession({
        metadata: { orderId: "99", orderNumber: "GEM-9999" },
      })
    );

    const result = await reconcileStripeCheckoutSession(ORDER, "cs_test_1");

    expect(result).toBe("pending");
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
  });

  it("does not change the order when the brand marker is missing", async () => {
    mocks.retrieve.mockResolvedValue(
      makeSession({
        metadata: { orderId: "3", orderNumber: "GEM-1531" },
      })
    );

    const result = await reconcileStripeCheckoutSession(ORDER, "cs_test_1");

    expect(result).toBe("pending");
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
  });

  it("does not change the order when the brand marker is foreign", async () => {
    mocks.retrieve.mockResolvedValue(
      makeSession({
        metadata: { orderId: "3", orderNumber: "GEM-1531", brand: "archdrill" },
      })
    );

    const result = await reconcileStripeCheckoutSession(ORDER, "cs_test_1");

    expect(result).toBe("pending");
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
  });

  it("does not change the order when the session is not paid", async () => {
    mocks.retrieve.mockResolvedValue(makeSession({ payment_status: "unpaid" }));

    const result = await reconcileStripeCheckoutSession(ORDER, "cs_test_1");

    expect(result).toBe("pending");
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
  });

  it("does not change the order when the session is expired", async () => {
    mocks.retrieve.mockResolvedValue(
      makeSession({ status: "expired", payment_status: "unpaid" })
    );

    const result = await reconcileStripeCheckoutSession(ORDER, "cs_test_1");

    expect(result).toBe("pending");
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
  });

  it("does not change the order when the currency is not CAD", async () => {
    mocks.retrieve.mockResolvedValue(
      makeSession({ currency: "usd", amount_total: 5763 })
    );

    const result = await reconcileStripeCheckoutSession(ORDER, "cs_test_1");

    expect(result).toBe("pending");
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
  });

  it("stays pending without calling Stripe when the secret key is missing", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "");

    const result = await reconcileStripeCheckoutSession(ORDER, "cs_test_1");

    expect(result).toBe("pending");
    expect(mocks.retrieve).not.toHaveBeenCalled();
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
  });

  it("stays pending when the Stripe SDK throws", async () => {
    mocks.retrieve.mockRejectedValue(new Error("stripe unavailable"));

    const result = await reconcileStripeCheckoutSession(ORDER, "cs_test_1");

    expect(result).toBe("pending");
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
  });

  it("stays pending when the session retrieve times out", async () => {
    mocks.retrieve.mockReturnValue(new Promise(() => {}));

    const result = await reconcileStripeCheckoutSession(ORDER, "cs_test_1", 5);

    expect(result).toBe("pending");
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
  });

  it("stays pending when markOrderPaid rejects", async () => {
    mocks.markOrderPaid.mockResolvedValue({
      ok: false,
      error: "order not found",
    });

    const result = await reconcileStripeCheckoutSession(ORDER, "cs_test_1");

    expect(result).toBe("pending");
  });

  it("stays pending without a session id or order total", async () => {
    expect(await reconcileStripeCheckoutSession(ORDER, "")).toBe("pending");
    expect(
      await reconcileStripeCheckoutSession({ id: 3, totals: null }, "cs_test_1")
    ).toBe("pending");
    expect(mocks.retrieve).not.toHaveBeenCalled();
  });
});
