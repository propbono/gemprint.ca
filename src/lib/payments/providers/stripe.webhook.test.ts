import Stripe from "stripe";
import { afterEach, describe, expect, it, vi } from "vitest";
import { normalizeStripeEvent, stripeProvider } from "./stripe";

// The real Stripe SDK is used here on purpose: `constructEvent` and
// `generateTestHeaderString` are pure HMAC helpers with no network access, so
// the signature verification under test is the real thing.
vi.mock("payload", async (importOriginal) => {
  const actual = await importOriginal<typeof import("payload")>();
  return { ...actual, getPayload: vi.fn() };
});

const TEST_SECRET = "whsec_test_123";

function checkoutSession(overrides: Record<string, unknown> = {}) {
  return {
    id: "cs_test_1",
    object: "checkout.session",
    payment_status: "paid",
    amount_total: 15086,
    currency: "cad",
    payment_intent: "pi_test_1",
    metadata: { orderId: "42", orderNumber: "GEM-1530", brand: "gemprint" },
    client_reference_id: "42",
    ...overrides,
  };
}

function stripeEvent(
  type: string,
  object: unknown,
  overrides: Record<string, unknown> = {}
): Stripe.Event {
  return {
    id: "evt_test_1",
    type,
    data: { object },
    ...overrides,
  } as unknown as Stripe.Event;
}

function signedRequest(
  event: unknown,
  {
    secret = TEST_SECRET,
    signature,
  }: { secret?: string; signature?: string | null } = {}
): { request: Request; body: string } {
  const body = JSON.stringify(event);
  const sig =
    signature === undefined
      ? Stripe.webhooks.generateTestHeaderString({ payload: body, secret })
      : signature;
  const headers = new Headers();
  if (sig != null) headers.set("stripe-signature", sig);
  return {
    request: new Request("http://localhost/api/payments/webhook/stripe", {
      method: "POST",
      headers,
      body,
    }),
    body,
  };
}

async function verify(
  event: unknown,
  {
    secret = TEST_SECRET,
    signature,
  }: { secret?: string; signature?: string | null } = {}
) {
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", secret);
  const { request, body } = signedRequest(event, { secret, signature });
  return stripeProvider.verifyAndParseWebhook?.(request, body);
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("normalizeStripeEvent", () => {
  it("reduces a paid checkout.session.completed to a paid event", () => {
    const event = normalizeStripeEvent(
      stripeEvent("checkout.session.completed", checkoutSession())
    );
    expect(event).toEqual({
      provider: "stripe",
      eventId: "evt_test_1",
      orderId: "42",
      reference: "pi_test_1",
      outcome: "paid",
      gross: 150.86,
      currency: "cad",
      rawType: "checkout.session.completed",
    });
  });

  it("ignores a checkout session that is not paid yet", () => {
    const event = normalizeStripeEvent(
      stripeEvent(
        "checkout.session.completed",
        checkoutSession({ payment_status: "unpaid" })
      )
    );
    expect(event?.outcome).toBe("ignored");
    expect(event?.rawType).toBe("checkout.session.completed");
  });

  it("treats async_payment_succeeded as paid", () => {
    const event = normalizeStripeEvent(
      stripeEvent(
        "checkout.session.async_payment_succeeded",
        checkoutSession({ payment_intent: "pi_async_1" })
      )
    );
    expect(event?.outcome).toBe("paid");
    expect(event?.reference).toBe("pi_async_1");
  });

  it("reduces async_payment_failed with our metadata to a failed outcome", () => {
    const event = normalizeStripeEvent(
      stripeEvent(
        "checkout.session.async_payment_failed",
        checkoutSession({ payment_intent: "pi_async_fail_1" })
      )
    );
    expect(event).toEqual({
      provider: "stripe",
      eventId: "evt_test_1",
      orderId: "42",
      reference: "pi_async_fail_1",
      outcome: "failed",
      gross: 150.86,
      currency: "cad",
      rawType: "checkout.session.async_payment_failed",
    });
  });

  it("reduces checkout.session.expired with our metadata to a failed outcome", () => {
    const event = normalizeStripeEvent(
      stripeEvent(
        "checkout.session.expired",
        checkoutSession({ payment_status: "unpaid", amount_total: 15086 })
      )
    );
    expect(event?.outcome).toBe("failed");
    expect(event?.orderId).toBe("42");
    expect(event?.rawType).toBe("checkout.session.expired");
  });

  it("reduces payment_intent.payment_failed with our intent metadata to a failed outcome", () => {
    const event = normalizeStripeEvent(
      stripeEvent("payment_intent.payment_failed", {
        id: "pi_failed_1",
        object: "payment_intent",
        metadata: { orderId: "42", orderNumber: "GEM-1530", brand: "gemprint" },
      })
    );
    expect(event).toEqual({
      provider: "stripe",
      eventId: "evt_test_1",
      orderId: "42",
      reference: "pi_failed_1",
      outcome: "failed",
      rawType: "payment_intent.payment_failed",
    });
  });

  it("ignores payment_intent.payment_failed without our brand marker", () => {
    const event = normalizeStripeEvent(
      stripeEvent("payment_intent.payment_failed", {
        id: "pi_failed_1",
        object: "payment_intent",
        metadata: { orderId: "42", orderNumber: "GEM-1530" },
      })
    );
    expect(event?.outcome).toBe("ignored");
    expect(event?.orderId).toBeUndefined();
  });

  it("ignores payment_intent.payment_failed with a foreign brand marker", () => {
    const event = normalizeStripeEvent(
      stripeEvent("payment_intent.payment_failed", {
        id: "pi_failed_1",
        object: "payment_intent",
        metadata: { orderId: "42", brand: "archdrill" },
      })
    );
    expect(event?.outcome).toBe("ignored");
    expect(event?.orderId).toBeUndefined();
  });

  it("ignores payment_intent.payment_failed with no metadata", () => {
    const event = normalizeStripeEvent(
      stripeEvent("payment_intent.payment_failed", {
        id: "pi_failed_1",
        object: "payment_intent",
      })
    );
    expect(event?.outcome).toBe("ignored");
    expect(event?.orderId).toBeUndefined();
  });

  it("ignores an expired session without our order id", () => {
    const event = normalizeStripeEvent(
      stripeEvent(
        "checkout.session.expired",
        checkoutSession({ metadata: {}, client_reference_id: "42" })
      )
    );
    expect(event?.outcome).toBe("ignored");
    expect(event?.orderId).toBeUndefined();
  });

  it("does not fall back to client_reference_id when metadata orderId is absent", () => {
    const event = normalizeStripeEvent(
      stripeEvent(
        "checkout.session.completed",
        checkoutSession({ metadata: {}, client_reference_id: "42" })
      )
    );
    expect(event?.orderId).toBeUndefined();
    expect(event?.outcome).toBe("ignored");
  });

  it("ignores a foreign ArchDrill-style paid session on the shared account", () => {
    const event = normalizeStripeEvent(
      stripeEvent(
        "checkout.session.completed",
        checkoutSession({
          metadata: { userId: "user_archdrill_1", lifetime: "true" },
          client_reference_id: "3f1c2a9e-8b7d-4c6a-9e2f-1a2b3c4d5e6f",
          amount_total: 5700,
        })
      )
    );
    expect(event?.outcome).toBe("ignored");
    expect(event?.orderId).toBeUndefined();
  });

  it("ignores a paid session with no metadata at all", () => {
    const event = normalizeStripeEvent(
      stripeEvent(
        "checkout.session.completed",
        checkoutSession({ metadata: null, client_reference_id: "42" })
      )
    );
    expect(event?.outcome).toBe("ignored");
    expect(event?.orderId).toBeUndefined();
  });

  it("ignores a session with our orderId but no brand marker", () => {
    const event = normalizeStripeEvent(
      stripeEvent(
        "checkout.session.completed",
        checkoutSession({
          metadata: { orderId: "42", orderNumber: "GEM-1530" },
        })
      )
    );
    expect(event?.outcome).toBe("ignored");
    expect(event?.orderId).toBeUndefined();
  });

  it("ignores a session with our orderId but a foreign brand marker", () => {
    const event = normalizeStripeEvent(
      stripeEvent(
        "checkout.session.completed",
        checkoutSession({
          metadata: {
            orderId: "42",
            orderNumber: "GEM-1530",
            brand: "archdrill",
          },
        })
      )
    );
    expect(event?.outcome).toBe("ignored");
    expect(event?.orderId).toBeUndefined();
  });

  it("accepts our session metadata carrying brand: gemprint", () => {
    const event = normalizeStripeEvent(
      stripeEvent(
        "checkout.session.completed",
        checkoutSession({
          metadata: {
            orderId: "42",
            orderNumber: "GEM-1530",
            brand: "gemprint",
          },
        })
      )
    );
    expect(event?.outcome).toBe("paid");
    expect(event?.orderId).toBe("42");
  });

  it("falls back to the session id when payment_intent is absent", () => {
    const event = normalizeStripeEvent(
      stripeEvent(
        "checkout.session.completed",
        checkoutSession({ payment_intent: null })
      )
    );
    expect(event?.reference).toBe("cs_test_1");
  });

  it("reports gross as undefined when amount_total is missing", () => {
    const event = normalizeStripeEvent(
      stripeEvent(
        "checkout.session.completed",
        checkoutSession({ amount_total: null })
      )
    );
    expect(event?.outcome).toBe("paid");
    expect(event?.gross).toBeUndefined();
  });

  it("carries a non-cad currency through for reconciliation", () => {
    const event = normalizeStripeEvent(
      stripeEvent(
        "checkout.session.completed",
        checkoutSession({ currency: "usd", amount_total: 10000 })
      )
    );
    expect(event?.currency).toBe("usd");
    expect(event?.gross).toBe(100);
  });

  it("ignores every other event type", () => {
    const event = normalizeStripeEvent(
      stripeEvent("charge.refunded", { id: "ch_1" })
    );
    expect(event).toEqual({
      provider: "stripe",
      eventId: "evt_test_1",
      reference: "evt_test_1",
      outcome: "ignored",
      rawType: "charge.refunded",
    });
  });
});

describe("stripeProvider.verifyAndParseWebhook", () => {
  it("verifies a signed paid event and returns the normalized shape", async () => {
    const event = await verify(
      stripeEvent("checkout.session.completed", checkoutSession())
    );
    expect(event).toMatchObject({
      provider: "stripe",
      outcome: "paid",
      orderId: "42",
      gross: 150.86,
      currency: "cad",
    });
  });

  it("returns null for a tampered signature", async () => {
    const body = JSON.stringify(
      stripeEvent("checkout.session.completed", checkoutSession())
    );
    const forged = Stripe.webhooks.generateTestHeaderString({
      payload: body,
      secret: "whsec_wrong_secret",
    });
    const event = await verify(
      stripeEvent("checkout.session.completed", checkoutSession()),
      { signature: forged }
    );
    expect(event).toBeNull();
  });

  it("returns null for a tampered body", async () => {
    const body = JSON.stringify(
      stripeEvent("checkout.session.completed", checkoutSession())
    );
    const signature = Stripe.webhooks.generateTestHeaderString({
      payload: body,
      secret: TEST_SECRET,
    });
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", TEST_SECRET);

    // The raw body differs from what was signed, so verification must fail.
    const tampered = `${body} `;
    const headers = new Headers({ "stripe-signature": signature });
    const request = new Request("http://localhost", {
      method: "POST",
      headers,
      body: tampered,
    });
    const event = await stripeProvider.verifyAndParseWebhook?.(
      request,
      tampered
    );
    expect(event).toBeNull();
  });

  it("returns null when the signature header is missing", async () => {
    const event = await verify(
      stripeEvent("checkout.session.completed", checkoutSession()),
      { signature: null }
    );
    expect(event).toBeNull();
  });

  it("returns null when STRIPE_WEBHOOK_SECRET is missing", async () => {
    const event = await verify(
      stripeEvent("checkout.session.completed", checkoutSession()),
      { secret: "" }
    );
    expect(event).toBeNull();
  });

  it("returns an ignored event for an unhandled event type", async () => {
    const event = await verify(stripeEvent("charge.refunded", { id: "ch_1" }));
    expect(event).toMatchObject({
      provider: "stripe",
      outcome: "ignored",
      rawType: "charge.refunded",
    });
  });

  it("verifies a signed foreign paid session as ignored", async () => {
    const event = await verify(
      stripeEvent(
        "checkout.session.completed",
        checkoutSession({
          metadata: { userId: "user_archdrill_1", lifetime: "true" },
          client_reference_id: "3f1c2a9e-8b7d-4c6a-9e2f-1a2b3c4d5e6f",
          amount_total: 5700,
        })
      )
    );
    expect(event).toMatchObject({
      provider: "stripe",
      outcome: "ignored",
    });
    expect(event?.orderId).toBeUndefined();
  });
});
