import { markOrderPaid } from "@/lib/payments/mark-order-paid";
import {
  markPaymentEventApplied,
  recordPaymentEvent,
} from "@/lib/payments/payment-events";
import type { Order } from "@/payload-types";
import Stripe from "stripe";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

// `markOrderPaid` and `recordPaymentEvent` are the two DB-touching seams the
// router calls; both are mocked so the route test exercises the real webhook
// plumbing (raw-body read, signature verification, registry resolution,
// status codes) without a database. The real Stripe SDK signs/verifies here.
vi.mock("@/lib/payments/mark-order-paid", () => ({
  markOrderPaid: vi.fn(),
}));
vi.mock("@/lib/payments/payment-events", () => ({
  recordPaymentEvent: vi.fn(),
  markPaymentEventApplied: vi.fn(),
}));

const WEBHOOK_SECRET = "whsec_test_123";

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

function stripeEvent(overrides: Record<string, unknown> = {}) {
  return {
    id: "evt_test_1",
    type: "checkout.session.completed",
    data: { object: checkoutSession() },
    ...overrides,
  };
}

function request(
  event: unknown,
  {
    secret = WEBHOOK_SECRET,
    signature,
  }: { secret?: string; signature?: string | null } = {}
) {
  const body = JSON.stringify(event);
  const sig =
    signature === undefined
      ? Stripe.webhooks.generateTestHeaderString({ payload: body, secret })
      : signature;
  const headers = new Headers();
  if (sig != null) headers.set("stripe-signature", sig);
  return new Request("http://localhost/api/payments/webhook/stripe", {
    method: "POST",
    headers,
    body,
  });
}

function post(
  event: unknown,
  opts: { secret?: string; signature?: string | null } = {}
) {
  return POST(request(event, opts), {
    params: Promise.resolve({ provider: "stripe" }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_123");
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", WEBHOOK_SECRET);
  vi.mocked(markOrderPaid).mockResolvedValue({
    ok: true,
    order: {} as Order,
    alreadyPaid: false,
  });
  vi.mocked(recordPaymentEvent).mockResolvedValue({ isNew: true, id: 1 });
  vi.mocked(markPaymentEventApplied).mockResolvedValue(undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("POST /api/payments/webhook/stripe", () => {
  it("marks the order paid for a valid signed paid event", async () => {
    const response = await post(stripeEvent());

    expect(response.status).toBe(200);
    expect(markOrderPaid).toHaveBeenCalledTimes(1);
    const [orderId, input] = vi.mocked(markOrderPaid).mock.calls[0];
    expect(orderId).toBe("42");
    expect(input).toMatchObject({
      provider: "stripe",
      reference: "pi_test_1",
      gross: 150.86,
      currency: "cad",
    });
    expect(recordPaymentEvent).toHaveBeenCalledTimes(1);
  });

  it("returns 400 for a tampered signature and does not mark paid", async () => {
    const body = JSON.stringify(stripeEvent());
    const forged = Stripe.webhooks.generateTestHeaderString({
      payload: body,
      secret: "whsec_wrong_secret",
    });

    const response = await post(stripeEvent(), { signature: forged });

    expect(response.status).toBe(400);
    expect(markOrderPaid).not.toHaveBeenCalled();
    expect(recordPaymentEvent).not.toHaveBeenCalled();
  });

  it("returns 400 for a missing signature", async () => {
    const response = await post(stripeEvent(), { signature: null });

    expect(response.status).toBe(400);
    expect(markOrderPaid).not.toHaveBeenCalled();
    expect(recordPaymentEvent).not.toHaveBeenCalled();
  });

  it("fails closed when STRIPE_WEBHOOK_SECRET is missing", async () => {
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "");

    const response = await post(stripeEvent());

    expect(response.status).toBe(400);
    expect(markOrderPaid).not.toHaveBeenCalled();
    expect(recordPaymentEvent).not.toHaveBeenCalled();
  });

  it("ignores an unhandled event type without marking paid", async () => {
    const response = await post(
      stripeEvent({
        type: "charge.refunded",
        data: { object: { id: "ch_1" } },
      })
    );

    expect(response.status).toBe(200);
    expect(markOrderPaid).not.toHaveBeenCalled();
    expect(recordPaymentEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: "stripe",
        eventId: "evt_test_1",
        type: "charge.refunded",
      })
    );
  });

  it("ignores a checkout session that is not paid", async () => {
    const response = await post(
      stripeEvent({
        data: { object: checkoutSession({ payment_status: "unpaid" }) },
      })
    );

    expect(response.status).toBe(200);
    expect(markOrderPaid).not.toHaveBeenCalled();
    expect(recordPaymentEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: "checkout.session.completed" })
    );
  });

  it("ignores a foreign ArchDrill-style paid session with 200 and no order changes", async () => {
    const response = await post(
      stripeEvent({
        data: {
          object: checkoutSession({
            metadata: { userId: "user_archdrill_1", lifetime: "true" },
            client_reference_id: "3f1c2a9e-8b7d-4c6a-9e2f-1a2b3c4d5e6f",
            amount_total: 5700,
          }),
        },
      })
    );

    expect(response.status).toBe(200);
    expect(markOrderPaid).not.toHaveBeenCalled();
    expect(recordPaymentEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: "stripe",
        eventId: "evt_test_1",
        type: "checkout.session.completed",
        orderId: null,
      })
    );
  });

  it("ignores a session using our orderId key without our brand marker", async () => {
    const response = await post(
      stripeEvent({
        data: {
          object: checkoutSession({
            metadata: { orderId: "42", orderNumber: "GEM-1530" },
          }),
        },
      })
    );

    expect(response.status).toBe(200);
    expect(markOrderPaid).not.toHaveBeenCalled();
    expect(recordPaymentEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: "stripe",
        orderId: null,
      })
    );
  });

  it("answers 200 for a signed paid session missing metadata orderId", async () => {
    const response = await post(
      stripeEvent({
        data: {
          object: checkoutSession({
            metadata: {},
            client_reference_id: "42",
          }),
        },
      })
    );

    expect(response.status).toBe(200);
    expect(markOrderPaid).not.toHaveBeenCalled();
    expect(recordPaymentEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: "stripe",
        orderId: null,
      })
    );
  });

  it("passes the provider currency through for reconciliation", async () => {
    await post(
      stripeEvent({
        data: {
          object: checkoutSession({ currency: "usd", amount_total: 10000 }),
        },
      })
    );

    const input = vi.mocked(markOrderPaid).mock.calls[0][1];
    expect(input.currency).toBe("usd");
    expect(input.gross).toBe(100);
  });

  it("returns 500 and keeps the claim when reconciliation fails", async () => {
    vi.mocked(markOrderPaid).mockResolvedValue({
      ok: false,
      error: "payment amount does not match order total",
    });

    const response = await post(stripeEvent());

    expect(response.status).toBe(500);
    expect(recordPaymentEvent).toHaveBeenCalledTimes(1);
    expect(markPaymentEventApplied).not.toHaveBeenCalled();
  });

  it("records an async_payment_failed event and leaves the order unchanged", async () => {
    const response = await post(
      stripeEvent({
        type: "checkout.session.async_payment_failed",
        data: {
          object: checkoutSession({
            payment_intent: "pi_async_fail_1",
            payment_status: "unpaid",
          }),
        },
      })
    );

    expect(response.status).toBe(200);
    expect(markOrderPaid).not.toHaveBeenCalled();
    expect(recordPaymentEvent).toHaveBeenCalledTimes(1);
    expect(recordPaymentEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: "stripe",
        eventId: "evt_test_1",
        type: "checkout.session.async_payment_failed",
        orderId: "42",
      })
    );
  });

  it("records a checkout.session.expired event and leaves the order unchanged", async () => {
    const response = await post(
      stripeEvent({
        type: "checkout.session.expired",
        data: {
          object: checkoutSession({ payment_status: "unpaid" }),
        },
      })
    );

    expect(response.status).toBe(200);
    expect(markOrderPaid).not.toHaveBeenCalled();
    expect(recordPaymentEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "checkout.session.expired",
        orderId: "42",
      })
    );
  });

  it("records a payment_intent.payment_failed event with our intent metadata", async () => {
    const response = await post(
      stripeEvent({
        type: "payment_intent.payment_failed",
        data: {
          object: {
            id: "pi_failed_1",
            object: "payment_intent",
            metadata: {
              orderId: "42",
              orderNumber: "GEM-1530",
              brand: "gemprint",
            },
          },
        },
      })
    );

    expect(response.status).toBe(200);
    expect(markOrderPaid).not.toHaveBeenCalled();
    expect(recordPaymentEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: "stripe",
        eventId: "evt_test_1",
        type: "payment_intent.payment_failed",
        orderId: "42",
      })
    );
  });

  it("ignores a payment_intent.payment_failed event without our brand marker", async () => {
    const response = await post(
      stripeEvent({
        type: "payment_intent.payment_failed",
        data: {
          object: {
            id: "pi_failed_1",
            object: "payment_intent",
            metadata: { orderId: "42", orderNumber: "GEM-1530" },
          },
        },
      })
    );

    expect(response.status).toBe(200);
    expect(markOrderPaid).not.toHaveBeenCalled();
    expect(recordPaymentEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "payment_intent.payment_failed",
        orderId: null,
      })
    );
  });

  it("dedupes a replay: 200 on both, but the duplicate never re-applies", async () => {
    let first = true;
    vi.mocked(recordPaymentEvent).mockImplementation(async () => {
      if (first) {
        first = false;
        return { isNew: true, id: 1 };
      }
      return { isNew: false, id: 1, status: "applied" };
    });
    vi.mocked(markOrderPaid).mockResolvedValue({
      ok: true,
      order: {} as Order,
      alreadyPaid: true,
    });

    const firstResponse = await post(stripeEvent());
    const secondResponse = await post(stripeEvent());

    expect(firstResponse.status).toBe(200);
    expect(secondResponse.status).toBe(200);
    expect(markOrderPaid).toHaveBeenCalledTimes(1);
    expect(recordPaymentEvent).toHaveBeenCalledTimes(2);
    expect(recordPaymentEvent).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: "checkout.session.completed",
      })
    );
  });
});
