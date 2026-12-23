import { beforeEach, describe, expect, it, vi } from "vitest";
import { ValidationError } from "payload";
import { orderStatusEndpoints } from "./order-status-endpoints";

type HandlerReq = Parameters<
  (typeof orderStatusEndpoints)[number]["handler"]
>[0];

function endpoint() {
  const found = orderStatusEndpoints.find(
    (candidate) => candidate.path === "/:id/status"
  );
  if (!found) throw new Error("missing /:id/status endpoint");
  return found;
}

type User = { collection: string; role?: string } | null;

function makeReq({
  id = "7",
  user = { collection: "users", role: "operator" },
  body = {},
  update = vi.fn(),
}: {
  id?: string | number;
  user?: User;
  body?: unknown;
  update?: ReturnType<typeof vi.fn>;
} = {}) {
  const payload = { update };
  return {
    routeParams: { id },
    user,
    payload,
    json: vi.fn().mockResolvedValue(body),
  } as unknown as HandlerReq;
}

function lifecycleError(message: string) {
  return new ValidationError({
    collection: "orders",
    errors: [{ message, path: "jobStatus" }],
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("POST /api/orders/:id/status", () => {
  const status = endpoint();

  it("rejects anonymous and customer callers with 401", async () => {
    const anonymous = await status.handler(makeReq({ user: null }));
    expect(anonymous.status).toBe(401);

    const customer = await status.handler(
      makeReq({ user: { collection: "customers" } })
    );
    expect(customer.status).toBe(401);
  });

  it("performs a job-status move through a normal Payload update", async () => {
    const update = vi.fn().mockResolvedValue({});
    const req = makeReq({ body: { jobStatus: "paid" }, update });

    const response = await status.handler(req);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true,
      message: 'Job status set to "paid"',
    });
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith({
      collection: "orders",
      id: "7",
      data: { jobStatus: "paid" },
      req,
    });
  });

  it("surfaces the lifecycle hook's message when a move is refused", async () => {
    const update = vi
      .fn()
      .mockRejectedValue(
        lifecycleError(
          'Invalid order status transition "quote" -> "delivered".'
        )
      );
    const response = await status.handler(
      makeReq({ body: { jobStatus: "delivered" }, update })
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      ok: false,
      message: 'Invalid order status transition "quote" -> "delivered".',
    });
  });

  it("rejects an unknown jobStatus value before touching Payload", async () => {
    const update = vi.fn();
    const response = await status.handler(
      makeReq({ body: { jobStatus: "not_a_status" }, update })
    );

    expect(response.status).toBe(400);
    expect(update).not.toHaveBeenCalled();
  });

  it("confirms an Interac payment by ticking operatorPaymentConfirmed", async () => {
    const update = vi.fn().mockResolvedValue({ paymentStatus: "paid" });
    const req = makeReq({ body: { confirmPayment: true }, update });

    const response = await status.handler(req);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true,
      message: "Payment confirmed",
    });
    expect(update).toHaveBeenCalledWith({
      collection: "orders",
      id: "7",
      data: { operatorPaymentConfirmed: true },
      req,
    });
  });

  it("rejects a confirm-payment update that did not mark the order paid", async () => {
    const update = vi.fn().mockResolvedValue({ paymentStatus: "pending" });
    const req = makeReq({ body: { confirmPayment: true }, update });

    const response = await status.handler(req);

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      ok: false,
      message:
        "Payment confirmation did not mark the order paid; please try again.",
    });
  });

  it("surfaces a hook error from the confirm-payment update", async () => {
    const update = vi.fn().mockRejectedValue(lifecycleError("Order not found"));
    const response = await status.handler(
      makeReq({ body: { confirmPayment: true }, update })
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      ok: false,
      message: "Order not found",
    });
  });
});
