import { describe, expect, it, vi } from "vitest";
import { orderPaymentEventsEndpoints } from "./order-payment-events-endpoints";

type HandlerReq = Parameters<
  (typeof orderPaymentEventsEndpoints)[number]["handler"]
>[0];

function endpoint() {
  const found = orderPaymentEventsEndpoints.find(
    (candidate) => candidate.path === "/:id/payment-events"
  );
  if (!found) throw new Error("missing /:id/payment-events endpoint");
  return found;
}

function makeReq({
  id = "42",
  user = { collection: "users", role: "operator" },
  findByID = vi.fn().mockResolvedValue({ id: 42 }),
  find = vi.fn().mockResolvedValue({ docs: [] }),
}: {
  id?: string;
  user?: { collection: string; role?: string } | null;
  findByID?: ReturnType<typeof vi.fn>;
  find?: ReturnType<typeof vi.fn>;
} = {}) {
  return {
    routeParams: { id },
    user,
    payload: { findByID, find },
  } as unknown as HandlerReq;
}

describe("GET /api/orders/:id/payment-events", () => {
  const events = endpoint();

  it("rejects non-operator callers with 401", async () => {
    const anonymous = await events.handler(makeReq({ user: null }));
    expect(anonymous.status).toBe(401);

    const customer = await events.handler(
      makeReq({ user: { collection: "customers" } })
    );
    expect(customer.status).toBe(401);
  });

  it("returns the order's payment events with capture reference and amount", async () => {
    const find = vi.fn().mockResolvedValue({
      docs: [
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
      ],
    });

    const response = await events.handler(makeReq({ find }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true,
      events: [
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
      ],
    });
  });
});
