// @vitest-environment node
import type { Order } from "@/payload-types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { orderPaymentEventsEndpoints } from "./order-payment-events-endpoints";

const originalEnv = { ...process.env };

type HandlerReq = Parameters<
  (typeof orderPaymentEventsEndpoints)[number]["handler"]
>[0];

function endpoint() {
  const found = orderPaymentEventsEndpoints.find(
    (candidate) =>
      candidate.method === "get" && candidate.path === "/:id/payment-events"
  );
  if (!found) throw new Error("missing payment-events endpoint");
  return found;
}

function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: 1530,
    orderNumber: "GEM-1530",
    channel: "manual",
    client: 42,
    jobStatus: "quote",
    invoiceStatus: "none",
    paymentStatus: "unpaid",
    items: [],
    totals: { subtotal: 0, shipping: 0, tax: 0, total: 0 },
    createdAt: "2026-12-22T15:00:00.000Z",
    updatedAt: "2026-12-22T15:00:00.000Z",
    ...overrides,
  } as Order;
}

type User = { collection: string; role?: string } | null;

function makeReq({
  id = "1530",
  user = { collection: "users", role: "operator" },
  order = makeOrder(),
  eventDocs,
}: {
  id?: string | number;
  user?: User;
  order?: Order | null;
  eventDocs?: unknown[];
} = {}) {
  const findByID = vi.fn(async (options: { collection: string }) => {
    if (options.collection === "orders") return order;
    return null;
  });
  const find = vi.fn(async (options: { collection: string }) => {
    if (options.collection === "payment-events") {
      return { docs: eventDocs ?? [] };
    }
    return { docs: [] };
  });
  const payload = {
    findByID,
    find,
    logger: { info: vi.fn(), warn: vi.fn() },
  };
  return {
    routeParams: { id },
    user,
    payload,
  } as unknown as HandlerReq;
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env = { ...originalEnv };
});

afterEach(() => {
  process.env = { ...originalEnv };
});

describe("GET /api/orders/:id/payment-events", () => {
  const list = endpoint();

  it("rejects anonymous and customer callers with 401", async () => {
    const anonymous = await list.handler(makeReq({ user: null }));
    expect(anonymous.status).toBe(401);
    const customer = await list.handler(
      makeReq({ user: { collection: "customers" } })
    );
    expect(customer.status).toBe(401);
  });

  it("returns only this order's Stripe failure attempts for an operator", async () => {
    const response = await list.handler(
      makeReq({
        eventDocs: [
          {
            id: 1,
            provider: "stripe",
            eventId: "evt_fail_1",
            type: "payment_intent.payment_failed",
            orderId: "1530",
            status: "claimed",
            receivedAt: "2026-12-26T00:16:00.000Z",
          },
          {
            id: 2,
            provider: "stripe",
            eventId: "evt_completed_1",
            type: "checkout.session.completed",
            orderId: "1530",
            status: "applied",
            receivedAt: "2026-12-26T00:20:00.000Z",
          },
          {
            id: 3,
            provider: "stripe",
            eventId: "evt_expired_1",
            type: "checkout.session.expired",
            orderId: "1530",
            status: "claimed",
            receivedAt: "2026-12-25T00:00:00.000Z",
          },
          {
            id: 4,
            provider: "stripe",
            eventId: "evt_other_order",
            type: "payment_intent.payment_failed",
            orderId: "9999",
            status: "claimed",
            receivedAt: "2026-12-26T01:00:00.000Z",
          },
        ],
      })
    );

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.ok).toBe(true);
    expect(body.attempts).toEqual([
      {
        id: 1,
        provider: "stripe",
        eventId: "evt_fail_1",
        type: "payment_intent.payment_failed",
        orderId: "1530",
        status: "claimed",
        receivedAt: "2026-12-26T00:16:00.000Z",
        reference: null,
        gross: null,
        currency: null,
        outcome: null,
      },
      {
        id: 3,
        provider: "stripe",
        eventId: "evt_expired_1",
        type: "checkout.session.expired",
        orderId: "1530",
        status: "claimed",
        receivedAt: "2026-12-25T00:00:00.000Z",
        reference: null,
        gross: null,
        currency: null,
        outcome: null,
      },
    ]);
  });

  it("returns this order's PayPal pending, denied and failed attempts with audit fields", async () => {
    const response = await list.handler(
      makeReq({
        id: "42",
        eventDocs: [
          {
            id: 7,
            provider: "paypal",
            eventId: "WH-DENIED-1",
            type: "PAYMENT.CAPTURE.DENIED",
            status: "recorded",
            orderId: "42",
            reference: "CAP-2",
            gross: 150.86,
            currency: "cad",
            outcome: "failed",
            receivedAt: "2026-12-24T15:48:00.000Z",
          },
          {
            id: 8,
            provider: "paypal",
            eventId: "WH-PENDING-1",
            type: "PAYMENT.CAPTURE.PENDING",
            status: "recorded",
            orderId: "42",
            reference: "CAP-1",
            gross: 150.86,
            currency: "cad",
            outcome: "ignored",
            receivedAt: "2026-12-24T15:40:00.000Z",
          },
          {
            id: 9,
            provider: "paypal",
            eventId: "WH-COMPLETED-1",
            type: "PAYMENT.CAPTURE.COMPLETED",
            status: "applied",
            orderId: "42",
            reference: "CAP-3",
            gross: 150.86,
            currency: "cad",
            outcome: "paid",
            receivedAt: "2026-12-24T16:00:00.000Z",
          },
        ],
      })
    );

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.ok).toBe(true);
    expect(body.attempts).toEqual([
      {
        id: 7,
        provider: "paypal",
        eventId: "WH-DENIED-1",
        type: "PAYMENT.CAPTURE.DENIED",
        orderId: "42",
        status: "recorded",
        receivedAt: "2026-12-24T15:48:00.000Z",
        reference: "CAP-2",
        gross: 150.86,
        currency: "cad",
        outcome: "failed",
      },
      {
        id: 8,
        provider: "paypal",
        eventId: "WH-PENDING-1",
        type: "PAYMENT.CAPTURE.PENDING",
        orderId: "42",
        status: "recorded",
        receivedAt: "2026-12-24T15:40:00.000Z",
        reference: "CAP-1",
        gross: 150.86,
        currency: "cad",
        outcome: "ignored",
      },
    ]);
  });

  it("scopes the query to the numeric order id", async () => {
    const req = makeReq({ eventDocs: [] });
    await list.handler(req);
    const payload = (
      req as unknown as { payload: { find: ReturnType<typeof vi.fn> } }
    ).payload;
    expect(payload.find).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: "payment-events",
        where: { orderId: { equals: "1530" } },
        depth: 0,
        overrideAccess: true,
      })
    );
  });

  it("returns 400 when the order does not exist", async () => {
    const response = await list.handler(makeReq({ order: null }));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      ok: false,
      message: "Order not found",
    });
  });
});
