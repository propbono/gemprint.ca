import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getEnabledPaymentProviders,
  registerPaymentProvider,
  resetPaymentProviders,
} from "../registry";
import type { PaymentOrder } from "../types";
import {
  type FakeOrderRow,
  type FakeOrdersPool,
  createFailingPool,
  createFakeOrdersPool,
} from "./pending-write.testkit";
import {
  STRIPE_CHECKOUT_AFTER_SUBMIT_MESSAGE,
  STRIPE_CHECKOUT_SUBMIT_MESSAGE,
  buildCheckoutLineItems,
  statementDescriptorSuffix,
  stripeEnabled,
  stripeProvider,
  toCents,
} from "./stripe";

const mocks = vi.hoisted(() => ({
  getPayload: vi.fn(),
  sessionsCreate: vi.fn(),
  sessionsExpire: vi.fn(),
  sessionsRetrieve: vi.fn(),
  couponsCreate: vi.fn(),
  Stripe: vi.fn(),
}));

vi.mock("stripe", () => ({ default: mocks.Stripe }));

// Vitest 5 constructs mock implementations with `new`, so this must be a
// regular function (not an arrow) to satisfy `new Stripe(...)`.
function mockStripeConstructor() {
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
}
vi.mock("payload", async (importOriginal) => {
  const actual = await importOriginal<typeof import("payload")>();
  return { ...actual, getPayload: mocks.getPayload };
});

function makeOrder(overrides: Partial<PaymentOrder> = {}): PaymentOrder {
  return {
    id: 1,
    orderNumber: "GEM-1530",
    items: [
      {
        name: "Business Cards · 3.5 x 1.75",
        description: "250 × 1 Side, Gloss AQ",
        quantity: 250,
        lineTotal: 88.5,
      },
      {
        name: "Postcards · 4 x 6",
        description: "100 × 2-sided",
        quantity: 100,
        lineTotal: 25,
      },
    ],
    totals: { subtotal: 113.5, tax: 17.36, shipping: 20, total: 150.86 },
    ...overrides,
  };
}

let fakeOrders: FakeOrdersPool;

beforeEach(() => {
  vi.clearAllMocks();
  resetPaymentProviders();
  mocks.Stripe.mockImplementation(mockStripeConstructor);
  mocks.sessionsCreate.mockResolvedValue({
    id: "cs_123",
    url: "https://checkout.stripe.com/pay/cs_123",
  });
  mocks.sessionsExpire.mockResolvedValue({ id: "cs_123", status: "expired" });
  mocks.sessionsRetrieve.mockResolvedValue(null);
  mocks.couponsCreate.mockResolvedValue({ id: "coupon_123" });
  fakeOrders = seedOrders(
    { id: 1, paymentStatus: "unpaid" },
    { id: 3, paymentStatus: "unpaid" }
  );
});

/** Seed the fake `orders` table and hand it to the Payload mock. */
function seedOrders(
  ...rows: Array<Partial<FakeOrderRow> & { id: number; paymentStatus: string }>
): FakeOrdersPool {
  const fake = createFakeOrdersPool(rows);
  mocks.getPayload.mockResolvedValue({ db: { pool: fake.pool } });
  return fake;
}

function openSessionFromCreate(
  callIndex: number,
  id: string,
  amountTotalCents: number
) {
  const params = mocks.sessionsCreate.mock.calls[callIndex][0];
  return {
    id,
    status: "open",
    url: `https://checkout.stripe.com/pay/${id}`,
    amount_total: amountTotalCents,
    currency: "cad",
    metadata: params.metadata,
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("toCents", () => {
  it("converts 2dp dollar amounts to integer minor units", () => {
    expect(toCents(88.5)).toBe(8850);
    expect(toCents(1.13)).toBe(113);
    expect(toCents(0.29)).toBe(29);
    expect(toCents(113.14)).toBe(11314);
    expect(toCents(Number.NaN)).toBe(0);
  });
});

describe("stripeEnabled", () => {
  it("is false without a secret key", () => {
    expect(stripeEnabled({ STRIPE_SECRET_KEY: "" })).toBe(false);
    expect(stripeEnabled({})).toBe(false);
  });

  it("is true with a key and no explicit opt-out", () => {
    expect(stripeEnabled({ STRIPE_SECRET_KEY: "sk_test_123" })).toBe(true);
    expect(
      stripeEnabled({ STRIPE_SECRET_KEY: "sk_test_123", PAYMENTS_ENABLED: "" })
    ).toBe(true);
  });

  it("is true with a key when both flags are unset", () => {
    expect(stripeEnabled({ STRIPE_SECRET_KEY: "sk_test_123" })).toBe(true);
    expect(
      stripeEnabled({
        STRIPE_SECRET_KEY: "sk_test_123",
        STRIPE_PAYMENTS_ENABLED: "",
        PAYMENTS_ENABLED: "",
      })
    ).toBe(true);
  });

  it("can be darkened with either flag", () => {
    expect(
      stripeEnabled({
        STRIPE_SECRET_KEY: "sk_test_123",
        STRIPE_PAYMENTS_ENABLED: "false",
      })
    ).toBe(false);
    expect(
      stripeEnabled({
        STRIPE_SECRET_KEY: "sk_test_123",
        STRIPE_PAYMENTS_ENABLED: "0",
      })
    ).toBe(false);
    expect(
      stripeEnabled({
        STRIPE_SECRET_KEY: "sk_test_123",
        PAYMENTS_ENABLED: "0",
      })
    ).toBe(false);
  });

  it("fails closed on off/no/typo values", () => {
    for (const value of ["off", "OFF", "no", "NO", "disabled", "yes", "on"]) {
      expect(
        stripeEnabled({
          STRIPE_SECRET_KEY: "sk_test_123",
          STRIPE_PAYMENTS_ENABLED: value,
        })
      ).toBe(false);
    }
  });

  it("global PAYMENTS_ENABLED=false wins over the Stripe rail flag and key", () => {
    expect(
      stripeEnabled({
        STRIPE_SECRET_KEY: "sk_test_123",
        STRIPE_PAYMENTS_ENABLED: "true",
        PAYMENTS_ENABLED: "false",
      })
    ).toBe(false);
    expect(
      stripeEnabled({
        STRIPE_SECRET_KEY: "sk_test_123",
        STRIPE_PAYMENTS_ENABLED: "1",
        PAYMENTS_ENABLED: "0",
      })
    ).toBe(false);
    expect(
      stripeEnabled({
        STRIPE_SECRET_KEY: "sk_test_123",
        STRIPE_PAYMENTS_ENABLED: "true",
        PAYMENTS_ENABLED: " FALSE ",
      })
    ).toBe(false);
    for (const value of ["off", "no", "disabled"]) {
      expect(
        stripeEnabled({
          STRIPE_SECRET_KEY: "sk_test_123",
          STRIPE_PAYMENTS_ENABLED: "true",
          PAYMENTS_ENABLED: value,
        })
      ).toBe(false);
    }
  });

  it("rail flag false disables Stripe even with global enabled and key present", () => {
    expect(
      stripeEnabled({
        STRIPE_SECRET_KEY: "sk_test_123",
        STRIPE_PAYMENTS_ENABLED: "false",
        PAYMENTS_ENABLED: "true",
      })
    ).toBe(false);
  });
});

describe("statementDescriptorSuffix", () => {
  it("defaults to GEMPRINT", () => {
    expect(statementDescriptorSuffix({})).toBe("GEMPRINT");
    expect(statementDescriptorSuffix({ STRIPE_STATEMENT_SUFFIX: "" })).toBe(
      "GEMPRINT"
    );
  });

  it("accepts a valid suffix and uppercases it", () => {
    expect(
      statementDescriptorSuffix({ STRIPE_STATEMENT_SUFFIX: "gemprintca" })
    ).toBe("GEMPRINTCA");
  });

  it("falls back to GEMPRINT for invalid suffixes", () => {
    expect(
      statementDescriptorSuffix({ STRIPE_STATEMENT_SUFFIX: "BAD SUFFIX!" })
    ).toBe("GEMPRINT");
    expect(
      statementDescriptorSuffix({ STRIPE_STATEMENT_SUFFIX: "12345" })
    ).toBe("GEMPRINT");
    expect(
      statementDescriptorSuffix({ STRIPE_STATEMENT_SUFFIX: "A".repeat(23) })
    ).toBe("GEMPRINT");
  });
});

describe("buildCheckoutLineItems", () => {
  it("prices every line in CAD as a quantity-1 line at its line total", () => {
    const lineItems = buildCheckoutLineItems(makeOrder());
    expect(lineItems).toHaveLength(4);
    for (const item of lineItems) {
      expect(item.quantity).toBe(1);
      expect(item.price_data.currency).toBe("cad");
    }
    expect(lineItems[0].price_data.unit_amount).toBe(8850);
    expect(lineItems[0].price_data.product_data).toMatchObject({
      name: "Business Cards · 3.5 x 1.75",
      description: "250 × 1 Side, Gloss AQ",
    });
  });

  it("adds delivery and HST lines whose sum equals the order total", () => {
    const lineItems = buildCheckoutLineItems(makeOrder());
    const sum = lineItems.reduce(
      (acc, item) => acc + item.price_data.unit_amount,
      0
    );
    expect(sum).toBe(toCents(150.86));
    expect(lineItems[2].price_data.product_data.name).toBe("Delivery");
    expect(lineItems[3].price_data.product_data.name).toBe("HST (13%)");
  });

  it("omits delivery and tax lines when they are zero", () => {
    const lineItems = buildCheckoutLineItems(
      makeOrder({
        items: [{ name: "Flyers", quantity: 100, lineTotal: 50 }],
        totals: { subtotal: 50, tax: 0, shipping: 0, total: 50 },
      })
    );
    expect(lineItems).toHaveLength(1);
  });

  it("omits a description when none is provided", () => {
    const lineItems = buildCheckoutLineItems(
      makeOrder({
        items: [{ name: "Flyers", quantity: 100, lineTotal: 50 }],
        totals: { subtotal: 50, tax: 0, shipping: 0, total: 50 },
      })
    );
    expect(lineItems[0].price_data.product_data.description).toBeUndefined();
  });

  it("adds a Design service line for summed design fees so lines equal the order total", () => {
    // Design fees live on orders.items[].designFee separately from the print
    // lineTotal, but are part of totals.subtotal (subtotal = Σ lineTotal + Σ
    // designFee). The Checkout lines must include them or the start() guard
    // rejects every "Design it for me" order.
    const order = makeOrder({
      items: [
        {
          name: "Business Cards · 3.5 x 1.75",
          description: "250 × 1 Side, Gloss AQ",
          quantity: 250,
          lineTotal: 20,
          designFee: 25,
        },
        {
          name: "Flyers · 8.5 x 11",
          description: "100 × 2-sided",
          quantity: 100,
          lineTotal: 202,
          designFee: 49,
        },
      ],
      totals: { subtotal: 296, tax: 38.48, shipping: 0, total: 334.48 },
    });
    const lineItems = buildCheckoutLineItems(order);
    const names = lineItems.map((item) => item.price_data.product_data.name);
    expect(names).toEqual([
      "Business Cards · 3.5 x 1.75",
      "Flyers · 8.5 x 11",
      "Design service",
      "HST (13%)",
    ]);
    const designLine = lineItems[2];
    expect(designLine.price_data.unit_amount).toBe(7400);
    const sum = lineItems.reduce(
      (acc, item) => acc + item.price_data.unit_amount,
      0
    );
    expect(sum).toBe(toCents(334.48));
  });

  it("matches the order total when the only extra charge is a design fee", () => {
    const lineItems = buildCheckoutLineItems(
      makeOrder({
        items: [
          { name: "Flyers", quantity: 100, lineTotal: 202, designFee: 49 },
        ],
        totals: { subtotal: 251, tax: 0, shipping: 0, total: 251 },
      })
    );
    expect(lineItems.map((item) => item.price_data.product_data.name)).toEqual([
      "Flyers",
      "Design service",
    ]);
    const designLine = lineItems[1];
    expect(designLine.quantity).toBe(1);
    expect(designLine.price_data.unit_amount).toBe(4900);
    const sum = lineItems.reduce(
      (acc, item) => acc + item.price_data.unit_amount,
      0
    );
    expect(sum).toBe(toCents(251));
  });

  it("sums only the non-zero design fees (partial design service) into a single line", () => {
    const lineItems = buildCheckoutLineItems(
      makeOrder({
        items: [
          {
            name: "Business Cards",
            quantity: 250,
            lineTotal: 20,
            designFee: 25,
          },
          { name: "Postcards", quantity: 500, lineTotal: 50, designFee: 0 },
          { name: "Flyers", quantity: 100, lineTotal: 30 },
        ],
        totals: { subtotal: 125, tax: 0, shipping: 0, total: 125 },
      })
    );
    expect(lineItems.map((item) => item.price_data.product_data.name)).toEqual([
      "Business Cards",
      "Postcards",
      "Flyers",
      "Design service",
    ]);
    expect(lineItems[3].price_data.unit_amount).toBe(2500);
    const sum = lineItems.reduce(
      (acc, item) => acc + item.price_data.unit_amount,
      0
    );
    expect(sum).toBe(toCents(125));
  });

  it("omits the Design service line when every design fee is zero", () => {
    const lineItems = buildCheckoutLineItems(
      makeOrder({
        items: [{ name: "Flyers", quantity: 100, lineTotal: 50, designFee: 0 }],
        totals: { subtotal: 50, tax: 6.5, shipping: 0, total: 56.5 },
      })
    );
    expect(
      lineItems.some(
        (item) => item.price_data.product_data.name === "Design service"
      )
    ).toBe(false);
    expect(lineItems).toHaveLength(2);
  });
});

describe("stripeProvider.start", () => {
  it("creates a Checkout Session and stores pending state on the order", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_123");

    const result = await stripeProvider.start(makeOrder(), {
      requestOrigin: "https://gemprint.ca/",
    });

    expect(result).toEqual({
      kind: "redirect",
      url: "https://checkout.stripe.com/pay/cs_123",
      reference: "cs_123",
    });

    const [params, options] = mocks.sessionsCreate.mock.calls[0];
    expect(params.mode).toBe("payment");
    expect(
      params.line_items.reduce(
        (acc: number, item: { price_data: { unit_amount: number } }) =>
          acc + item.price_data.unit_amount,
        0
      )
    ).toBe(toCents(150.86));
    expect(
      params.line_items.map(
        (item: { price_data: { currency: string } }) => item.price_data.currency
      )
    ).toEqual(["cad", "cad", "cad", "cad"]);
    expect(params.success_url).toBe(
      "https://gemprint.ca/checkout/confirmation?order=GEM-1530"
    );
    expect(params.cancel_url).toBe(
      "https://gemprint.ca/checkout/confirmation?order=GEM-1530&cancelled=1"
    );
    expect(params).not.toHaveProperty("client_reference_id");
    expect(params.metadata).toMatchObject({
      orderId: "1",
      orderNumber: "GEM-1530",
      brand: "gemprint",
    });
    expect(params.metadata.checkoutFingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(params.automatic_tax).toEqual({ enabled: false });
    expect(params.custom_text).toEqual({
      submit: { message: STRIPE_CHECKOUT_SUBMIT_MESSAGE },
      after_submit: { message: STRIPE_CHECKOUT_AFTER_SUBMIT_MESSAGE },
    });
    expect(params.payment_intent_data.statement_descriptor_suffix).toBe(
      "GEMPRINT"
    );
    expect(params.payment_intent_data.metadata).toEqual({
      orderId: "1",
      orderNumber: "GEM-1530",
      brand: "gemprint",
    });
    expect(options.idempotencyKey).toMatch(/^order-1-[a-f0-9]{64}$/);

    // The pending write is a single conditional UPDATE guarded on the order
    // still being unpaid/pending, with the session id as the reference.
    expect(fakeOrders.rows.get(1)).toEqual({
      id: 1,
      paymentStatus: "pending",
      paymentProvider: "stripe",
      paymentReference: "cs_123",
    });
    expect(fakeOrders.queries).toHaveLength(1);
    expect(fakeOrders.queries[0].text).toContain(`UPDATE "orders"`);
    expect(fakeOrders.queries[0].text).toMatch(
      /"payment_status"\s+IN\s*\(\s*'unpaid'\s*,\s*'pending'\s*\)/
    );
    expect(fakeOrders.queries[0].values).toEqual([1, "stripe", "cs_123"]);
    expect(mocks.sessionsExpire).not.toHaveBeenCalled();
  });

  it("disables Stripe Automatic Tax so our explicit HST line is the only tax", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_123");

    // Regression for GEM-1531: $31.00 item + $20.00 delivery + $6.63 HST =
    // $57.63. Stripe Automatic Tax previously added another 13%, charging
    // $65.12 while the order total said $57.63.
    const result = await stripeProvider.start(
      makeOrder({
        id: 3,
        orderNumber: "GEM-1531",
        items: [
          {
            name: "Business Cards · 3.5 x 1.75",
            description: "250 × 1 Side, Gloss AQ",
            quantity: 250,
            lineTotal: 31,
          },
        ],
        totals: { subtotal: 31, tax: 6.63, shipping: 20, total: 57.63 },
      }),
      { requestOrigin: "https://gemprint.ca" }
    );

    expect(result.kind).toBe("redirect");
    const [params] = mocks.sessionsCreate.mock.calls[0];
    expect(params.automatic_tax).toEqual({ enabled: false });
    const lineTotal = params.line_items.reduce(
      (acc: number, item: { price_data: { unit_amount: number } }) =>
        acc + item.price_data.unit_amount,
      0
    );
    expect(lineTotal).toBe(5763);
    expect(lineTotal).toBe(toCents(57.63));
    expect(
      params.line_items.map(
        (item: { price_data: { product_data: { name: string } } }) =>
          item.price_data.product_data.name
      )
    ).toEqual(["Business Cards · 3.5 x 1.75", "Delivery", "HST (13%)"]);
  });

  it("creates a session for an order with a design fee instead of failing reconciliation", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_123");

    // Regression: GEM-1537 (captain's staging order) and GEM-1539. The item's
    // $49 design fee is part of totals.subtotal/total but was missing from the
    // Checkout lines, so start() returned the amount-mismatch error and the
    // customer could not pay by card.
    const result = await stripeProvider.start(
      makeOrder({
        id: 3,
        orderNumber: "GEM-1539",
        items: [
          {
            name: "Business Cards · 3.5 x 2",
            description: "250 × 3.5 x 2, Front and Back",
            quantity: 250,
            lineTotal: 20,
            designFee: 25,
          },
        ],
        totals: { subtotal: 45, tax: 8.45, shipping: 20, total: 73.45 },
      }),
      { requestOrigin: "https://gemprint.ca" }
    );

    expect(result).toEqual({
      kind: "redirect",
      url: "https://checkout.stripe.com/pay/cs_123",
      reference: "cs_123",
    });
    const [params] = mocks.sessionsCreate.mock.calls[0];
    const names = params.line_items.map(
      (item: { price_data: { product_data: { name: string } } }) =>
        item.price_data.product_data.name
    );
    expect(names).toEqual([
      "Business Cards · 3.5 x 2",
      "Design service",
      "Delivery",
      "HST (13%)",
    ]);
    const lineTotal = params.line_items.reduce(
      (acc: number, item: { price_data: { unit_amount: number } }) =>
        acc + item.price_data.unit_amount,
      0
    );
    expect(lineTotal).toBe(toCents(73.45));
    expect(fakeOrders.rows.get(3)).toMatchObject({
      paymentStatus: "pending",
      paymentProvider: "stripe",
      paymentReference: "cs_123",
    });
  });

  it("reconciles a discounted order that also carries a design fee", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_123");

    // Stored totals: subtotal 145 (100 print + 45 design), discount 20, HST
    // 13% on (145 - 20 + 10 shipping) = 17.55, total 152.55. The Checkout
    // lines (print 100 + design 45 + delivery 10 + HST 17.55) sum to 172.55
    // and the amount_off coupon must bring the session back to 152.55.
    const result = await stripeProvider.start(
      makeOrder({
        items: [
          {
            name: "Business Cards · 3.5 x 1.75",
            description: "250 × 1 Side, Gloss AQ",
            quantity: 250,
            lineTotal: 100,
            designFee: 45,
          },
        ],
        totals: {
          subtotal: 145,
          discount: 20,
          tax: 17.55,
          shipping: 10,
          total: 152.55,
        },
      }),
      { requestOrigin: "https://gemprint.ca" }
    );

    expect(result.kind).toBe("redirect");
    expect(mocks.couponsCreate).toHaveBeenCalledWith(
      {
        amount_off: 2000,
        currency: "cad",
        duration: "once",
      },
      { idempotencyKey: "order-1-discount-2000" }
    );
    const [params] = mocks.sessionsCreate.mock.calls[0];
    expect(
      params.line_items.map(
        (item: { price_data: { product_data: { name: string } } }) =>
          item.price_data.product_data.name
      )
    ).toEqual([
      "Business Cards · 3.5 x 1.75",
      "Design service",
      "Delivery",
      "HST (13%)",
    ]);
    expect(params.discounts).toEqual([{ coupon: "coupon_123" }]);
    const lineSum = params.line_items.reduce(
      (acc: number, item: { price_data: { unit_amount: number } }) =>
        acc + item.price_data.unit_amount,
      0
    );
    expect(lineSum).toBe(toCents(172.55));
    expect(lineSum - 2000).toBe(toCents(152.55));
  });

  it("sets hosted Checkout custom_text that explains the post-payment redirect", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_123");

    await stripeProvider.start(makeOrder(), {
      requestOrigin: "https://gemprint.ca",
    });

    const [params] = mocks.sessionsCreate.mock.calls[0];
    const submit = params.custom_text.submit.message;
    const afterSubmit = params.custom_text.after_submit.message;

    // Hosted Checkout accepts plain text only, max 1200 characters each.
    expect(typeof submit).toBe("string");
    expect(typeof afterSubmit).toBe("string");
    expect(submit.length).toBeGreaterThan(0);
    expect(afterSubmit.length).toBeGreaterThan(0);
    expect(submit.length).toBeLessThanOrEqual(1200);
    expect(afterSubmit.length).toBeLessThanOrEqual(1200);

    expect(submit).toMatch(/redirect/i);
    expect(submit).toMatch(/gemprint\.ca/i);
    expect(afterSubmit).toMatch(/confirm your payment/i);
    expect(afterSubmit).toMatch(/redirect/i);
    expect(afterSubmit).toMatch(/gemprint\.ca/i);
    // Must stay truthful if a card attempt fails and Stripe keeps the customer
    // on the page instead of redirecting.
    expect(afterSubmit).toMatch(/did not go through/i);
    expect(afterSubmit).toMatch(/try again/i);
    // Plain text only — no markup or clickable links.
    expect(afterSubmit).not.toMatch(/<[a-z][^>]*>/i);
    expect(afterSubmit).not.toMatch(/https?:\/\//i);
  });

  it("omits discounts when the order has no discount", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_123");

    await stripeProvider.start(makeOrder(), {
      requestOrigin: "https://gemprint.ca",
    });

    const [params] = mocks.sessionsCreate.mock.calls[0];
    expect(params).not.toHaveProperty("discounts");
    expect(mocks.couponsCreate).not.toHaveBeenCalled();
  });

  it("uses the configured statement descriptor suffix", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_123");
    vi.stubEnv("STRIPE_STATEMENT_SUFFIX", "gemprint");

    await stripeProvider.start(makeOrder(), {
      requestOrigin: "https://gemprint.ca",
    });

    const [params] = mocks.sessionsCreate.mock.calls[0];
    expect(params.payment_intent_data.statement_descriptor_suffix).toBe(
      "GEMPRINT"
    );
  });

  it("returns an error when Stripe rejects the session", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_123");
    mocks.sessionsCreate.mockRejectedValue(new Error("card declined"));

    const result = await stripeProvider.start(makeOrder(), {
      requestOrigin: "https://gemprint.ca",
    });

    expect(result).toEqual({
      kind: "error",
      message: "We could not start your payment — please try again.",
    });
  });

  it("applies an order discount as a one-time amount_off coupon so the session charges the discounted total", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_123");

    const result = await stripeProvider.start(
      makeOrder({
        items: [
          {
            name: "Business Cards · 3.5 x 1.75",
            description: "250 × 1 Side, Gloss AQ",
            quantity: 250,
            lineTotal: 100,
          },
        ],
        totals: {
          subtotal: 100,
          discount: 20,
          tax: 11.7,
          shipping: 10,
          total: 101.7,
        },
      }),
      { requestOrigin: "https://gemprint.ca" }
    );

    expect(result.kind).toBe("redirect");
    expect(mocks.couponsCreate).toHaveBeenCalledWith(
      {
        amount_off: 2000,
        currency: "cad",
        duration: "once",
      },
      { idempotencyKey: "order-1-discount-2000" }
    );
    const [params] = mocks.sessionsCreate.mock.calls[0];
    expect(params.discounts).toEqual([{ coupon: "coupon_123" }]);
    const lineSum = params.line_items.reduce(
      (acc: number, item: { price_data: { unit_amount: number } }) =>
        acc + item.price_data.unit_amount,
      0
    );
    expect(lineSum - 2000).toBe(toCents(101.7));
  });

  it("scopes the coupon idempotency key to the discount amount so a changed discount is not served a stale coupon", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_123");

    const orderBase = {
      items: [
        {
          name: "Business Cards · 3.5 x 1.75",
          description: "250 × 1 Side, Gloss AQ",
          quantity: 250,
          lineTotal: 100,
        },
      ],
    };

    await stripeProvider.start(
      makeOrder({
        ...orderBase,
        totals: {
          subtotal: 100,
          discount: 20,
          tax: 10.4,
          shipping: 0,
          total: 90.4,
        },
      }),
      { requestOrigin: "https://gemprint.ca" }
    );
    await stripeProvider.start(
      makeOrder({
        ...orderBase,
        totals: {
          subtotal: 100,
          discount: 25,
          tax: 9.75,
          shipping: 0,
          total: 84.75,
        },
      }),
      { requestOrigin: "https://gemprint.ca" }
    );

    expect(mocks.couponsCreate.mock.calls[0][1]).toEqual({
      idempotencyKey: "order-1-discount-2000",
    });
    expect(mocks.couponsCreate.mock.calls[1][1]).toEqual({
      idempotencyKey: "order-1-discount-2500",
    });
  });

  it("scopes the Checkout Session idempotency key to the order content and expires the stale pending session when the order total changes", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_123");
    mocks.sessionsCreate
      .mockResolvedValueOnce({
        id: "cs_old",
        url: "https://checkout.stripe.com/pay/cs_old",
      })
      .mockResolvedValueOnce({
        id: "cs_new",
        url: "https://checkout.stripe.com/pay/cs_new",
      });

    const orderBase = {
      items: [
        {
          name: "Business Cards · 3.5 x 1.75",
          description: "250 × 1 Side, Gloss AQ",
          quantity: 250,
          lineTotal: 100,
        },
      ],
    };

    await stripeProvider.start(
      makeOrder({
        ...orderBase,
        totals: {
          subtotal: 100,
          discount: 20,
          tax: 10.4,
          shipping: 0,
          total: 90.4,
        },
      }),
      { requestOrigin: "https://gemprint.ca" }
    );
    const result = await stripeProvider.start(
      makeOrder({
        ...orderBase,
        paymentProvider: "stripe",
        paymentReference: "cs_old",
        totals: {
          subtotal: 100,
          discount: 25,
          tax: 9.75,
          shipping: 0,
          total: 84.75,
        },
      }),
      { requestOrigin: "https://gemprint.ca" }
    );

    expect(result).toEqual({
      kind: "redirect",
      url: "https://checkout.stripe.com/pay/cs_new",
      reference: "cs_new",
    });
    const firstKey = mocks.sessionsCreate.mock.calls[0][1].idempotencyKey;
    const secondKey = mocks.sessionsCreate.mock.calls[1][1].idempotencyKey;
    expect(firstKey).toMatch(/^order-1-[a-f0-9]{64}$/);
    expect(secondKey).toMatch(/^order-1-[a-f0-9]{64}$/);
    expect(secondKey).not.toBe(firstKey);
    expect(mocks.sessionsExpire).toHaveBeenCalledTimes(1);
    expect(mocks.sessionsExpire).toHaveBeenCalledWith("cs_old");
    expect(fakeOrders.rows.get(1)).toMatchObject({
      paymentStatus: "pending",
      paymentProvider: "stripe",
      paymentReference: "cs_new",
    });
  });

  it("reuses an open recorded pending session that matches the current order without expiring it", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_123");

    await stripeProvider.start(
      makeOrder({ updatedAt: "2027-01-01T00:00:00Z" }),
      {
        requestOrigin: "https://gemprint.ca",
      }
    );
    mocks.sessionsRetrieve.mockResolvedValue(
      openSessionFromCreate(0, "cs_123", toCents(150.86))
    );

    const result = await stripeProvider.start(
      makeOrder({
        updatedAt: "2027-01-01T00:01:00Z",
        paymentProvider: "stripe",
        paymentReference: "cs_123",
      }),
      { requestOrigin: "https://gemprint.ca" }
    );

    expect(result).toEqual({
      kind: "redirect",
      url: "https://checkout.stripe.com/pay/cs_123",
      reference: "cs_123",
    });
    expect(mocks.sessionsRetrieve).toHaveBeenCalledWith("cs_123");
    expect(mocks.sessionsCreate).toHaveBeenCalledTimes(1);
    expect(mocks.sessionsExpire).not.toHaveBeenCalled();
  });

  it("mints a fresh session with a new key when the recorded pending session is expired", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_123");
    mocks.sessionsCreate
      .mockResolvedValueOnce({
        id: "cs_old",
        url: "https://checkout.stripe.com/pay/cs_old",
      })
      .mockResolvedValueOnce({
        id: "cs_new",
        url: "https://checkout.stripe.com/pay/cs_new",
      });

    await stripeProvider.start(
      makeOrder({ updatedAt: "2027-01-01T00:00:00Z" }),
      {
        requestOrigin: "https://gemprint.ca",
      }
    );
    const expired = openSessionFromCreate(0, "cs_old", toCents(150.86));
    mocks.sessionsRetrieve.mockResolvedValue({
      ...expired,
      status: "expired",
    });

    const result = await stripeProvider.start(
      makeOrder({
        updatedAt: "2027-01-01T00:00:00Z",
        paymentProvider: "stripe",
        paymentReference: "cs_old",
      }),
      { requestOrigin: "https://gemprint.ca" }
    );

    expect(result).toEqual({
      kind: "redirect",
      url: "https://checkout.stripe.com/pay/cs_new",
      reference: "cs_new",
    });
    expect(mocks.sessionsCreate).toHaveBeenCalledTimes(2);
    expect(mocks.sessionsCreate.mock.calls[0][1].idempotencyKey).not.toBe(
      mocks.sessionsCreate.mock.calls[1][1].idempotencyKey
    );
    expect(mocks.sessionsExpire).toHaveBeenCalledWith("cs_old");
  });

  it("mints a distinct session when the total is unchanged but the composition changed", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_123");
    mocks.sessionsCreate
      .mockResolvedValueOnce({
        id: "cs_discounted",
        url: "https://checkout.stripe.com/pay/cs_discounted",
      })
      .mockResolvedValueOnce({
        id: "cs_plain",
        url: "https://checkout.stripe.com/pay/cs_plain",
      });

    const discounted = makeOrder({
      updatedAt: "2027-01-01T00:00:00Z",
      items: [
        {
          name: "Business Cards",
          description: "250 × 1 Side",
          quantity: 250,
          lineTotal: 100,
        },
      ],
      totals: {
        subtotal: 100,
        discount: 10,
        tax: 11.7,
        shipping: 0,
        total: 101.7,
      },
    });
    const plain = makeOrder({
      updatedAt: "2027-01-01T00:01:00Z",
      paymentProvider: "stripe",
      paymentReference: "cs_discounted",
      items: [
        {
          name: "Business Cards",
          description: "250 × 1 Side",
          quantity: 250,
          lineTotal: 90,
        },
      ],
      totals: {
        subtotal: 90,
        discount: 0,
        tax: 11.7,
        shipping: 0,
        total: 101.7,
      },
    });

    await stripeProvider.start(discounted, {
      requestOrigin: "https://gemprint.ca",
    });
    mocks.sessionsRetrieve.mockResolvedValue(
      openSessionFromCreate(0, "cs_discounted", toCents(101.7))
    );
    const result = await stripeProvider.start(plain, {
      requestOrigin: "https://gemprint.ca",
    });

    expect(result).toEqual({
      kind: "redirect",
      url: "https://checkout.stripe.com/pay/cs_plain",
      reference: "cs_plain",
    });
    expect(mocks.sessionsCreate).toHaveBeenCalledTimes(2);
    expect(mocks.sessionsCreate.mock.calls[0][1].idempotencyKey).not.toBe(
      mocks.sessionsCreate.mock.calls[1][1].idempotencyKey
    );
    expect(mocks.sessionsExpire).toHaveBeenCalledWith("cs_discounted");
  });

  it("never replays an expired session when the order content reverts A → B → A", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_123");
    mocks.sessionsCreate
      .mockResolvedValueOnce({
        id: "cs_a1",
        url: "https://checkout.stripe.com/pay/cs_a1",
      })
      .mockResolvedValueOnce({
        id: "cs_b",
        url: "https://checkout.stripe.com/pay/cs_b",
      })
      .mockResolvedValueOnce({
        id: "cs_a2",
        url: "https://checkout.stripe.com/pay/cs_a2",
      });

    const contentA = {
      items: [
        {
          name: "Flyers",
          description: "100 × 1 Side",
          quantity: 100,
          lineTotal: 100,
        },
      ],
      totals: {
        subtotal: 100,
        discount: 10,
        tax: 11.7,
        shipping: 0,
        total: 101.7,
      },
    };
    const contentB = {
      items: [
        {
          name: "Flyers",
          description: "100 × 1 Side",
          quantity: 100,
          lineTotal: 100,
        },
      ],
      totals: {
        subtotal: 100,
        discount: 25,
        tax: 9.75,
        shipping: 0,
        total: 84.75,
      },
    };

    await stripeProvider.start(
      makeOrder({ ...contentA, updatedAt: "2027-01-01T00:00:00Z" }),
      { requestOrigin: "https://gemprint.ca" }
    );
    mocks.sessionsRetrieve.mockResolvedValueOnce(
      openSessionFromCreate(0, "cs_a1", toCents(101.7))
    );
    await stripeProvider.start(
      makeOrder({
        ...contentB,
        updatedAt: "2027-01-01T00:01:00Z",
        paymentProvider: "stripe",
        paymentReference: "cs_a1",
      }),
      { requestOrigin: "https://gemprint.ca" }
    );
    mocks.sessionsRetrieve.mockResolvedValueOnce(
      openSessionFromCreate(1, "cs_b", toCents(84.75))
    );
    const result = await stripeProvider.start(
      makeOrder({
        ...contentA,
        updatedAt: "2027-01-01T00:02:00Z",
        paymentProvider: "stripe",
        paymentReference: "cs_b",
      }),
      { requestOrigin: "https://gemprint.ca" }
    );

    expect(result).toEqual({
      kind: "redirect",
      url: "https://checkout.stripe.com/pay/cs_a2",
      reference: "cs_a2",
    });
    expect(mocks.sessionsCreate).toHaveBeenCalledTimes(3);
    const keys = mocks.sessionsCreate.mock.calls.map(
      (call) => call[1].idempotencyKey
    );
    expect(new Set(keys).size).toBe(3);
    expect(mocks.sessionsExpire).toHaveBeenCalledWith("cs_a1");
    expect(mocks.sessionsExpire).toHaveBeenCalledWith("cs_b");
  });

  it("refuses to mint a session when line items do not reconcile to the total", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_123");

    const result = await stripeProvider.start(
      makeOrder({
        totals: { subtotal: 113.5, tax: 17.36, shipping: 20, total: 1 },
      }),
      { requestOrigin: "https://gemprint.ca" }
    );

    expect(result).toEqual({
      kind: "error",
      message: "The order total does not match its line items.",
    });
    expect(mocks.sessionsCreate).not.toHaveBeenCalled();
  });

  it("is disabled and errors cleanly without a secret key", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "");

    expect(stripeProvider.enabled()).toBe(false);
    expect(await stripeProvider.start(makeOrder(), {})).toEqual({
      kind: "error",
      message: "Stripe is not configured.",
    });
  });

  it.each(["paid", "refunded", "failed"])(
    "refuses to regress an order that is already %s, expiring the fresh session",
    async (paymentStatus) => {
      vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_123");
      fakeOrders = seedOrders({
        id: 1,
        paymentStatus,
        paymentProvider: "stripe",
        paymentReference: "pi_existing_paid",
      });

      const result = await stripeProvider.start(makeOrder(), {
        requestOrigin: "https://gemprint.ca",
      });

      expect(result).toEqual({
        kind: "error",
        message: "We could not start your payment — please try again.",
      });
      // No pending downgrade was written and the paid reference survived.
      expect(fakeOrders.rows.get(1)).toEqual({
        id: 1,
        paymentStatus,
        paymentProvider: "stripe",
        paymentReference: "pi_existing_paid",
      });
      // The session we minted must not stay payable.
      expect(mocks.sessionsExpire).toHaveBeenCalledWith("cs_123");
    }
  );

  it("returns the generic error and keeps the session for retry when the pending write fails", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_123");
    mocks.getPayload.mockResolvedValue({
      db: { pool: createFailingPool().pool },
    });

    const result = await stripeProvider.start(makeOrder(), {
      requestOrigin: "https://gemprint.ca",
    });

    expect(result).toEqual({
      kind: "error",
      message: "We could not start your payment — please try again.",
    });
    // A transient database error is not a lost claim: the idempotent retry
    // must still get this same, usable session back.
    expect(mocks.sessionsExpire).not.toHaveBeenCalled();
  });

  it("still returns the generic error when expiring the rejected session fails", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_123");
    fakeOrders = seedOrders({ id: 1, paymentStatus: "paid" });
    mocks.sessionsExpire.mockRejectedValue(new Error("stripe down"));

    const result = await stripeProvider.start(makeOrder(), {
      requestOrigin: "https://gemprint.ca",
    });

    expect(result).toEqual({
      kind: "error",
      message: "We could not start your payment — please try again.",
    });
  });
});

describe("stripe provider registration", () => {
  it("shows stripe only when the secret key is present", () => {
    registerPaymentProvider(stripeProvider);

    vi.stubEnv("STRIPE_SECRET_KEY", "");
    vi.stubEnv("STRIPE_PAYMENTS_ENABLED", "");
    vi.stubEnv("PAYMENTS_ENABLED", "");
    expect(getEnabledPaymentProviders().map((provider) => provider.id)).toEqual(
      []
    );

    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_123");
    expect(getEnabledPaymentProviders().map((provider) => provider.id)).toEqual(
      ["stripe"]
    );
  });
});
