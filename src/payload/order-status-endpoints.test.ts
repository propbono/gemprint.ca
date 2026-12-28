import { beforeEach, describe, expect, it, vi } from "vitest";
import { ValidationError } from "payload";
import { Orders } from "@/collections/Orders";
import { orderStatusEndpoints } from "./order-status-endpoints";

const mocks = vi.hoisted(() => ({
  markOrderPaid: vi.fn(),
}));

vi.mock("@/lib/payments/mark-order-paid", () => ({
  markOrderPaid: mocks.markOrderPaid,
}));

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
  findByID = vi.fn(),
}: {
  id?: string | number;
  user?: User;
  body?: unknown;
  update?: ReturnType<typeof vi.fn>;
  findByID?: ReturnType<typeof vi.fn>;
} = {}) {
  const payload = { update, findByID };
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
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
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

  it("confirms an Interac payment through markOrderPaid and sets operatorPaymentConfirmed", async () => {
    const update = vi.fn().mockResolvedValue({});
    const findByID = vi.fn().mockResolvedValue({
      paymentStatus: "pending",
      orderNumber: "GEM-1530",
      totals: { total: 150.86 },
    });
    mocks.markOrderPaid.mockResolvedValue({
      ok: true,
      order: { id: "7" },
      alreadyPaid: false,
    });
    const req = makeReq({ body: { confirmPayment: true }, update, findByID });

    const response = await status.handler(req);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true,
      message: "Payment confirmed",
    });
    expect(findByID).toHaveBeenCalledWith({
      collection: "orders",
      id: "7",
      depth: 0,
      overrideAccess: true,
      disableErrors: true,
    });
    expect(mocks.markOrderPaid).toHaveBeenCalledWith("7", {
      provider: "interac",
      reference: "GEM-1530",
      gross: 150.86,
    });
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith({
      collection: "orders",
      id: "7",
      data: { operatorPaymentConfirmed: true },
      req,
    });
  });

  it("reports already-paid instead of confirming when markOrderPaid loses the claim", async () => {
    const update = vi.fn();
    const findByID = vi
      .fn()
      .mockResolvedValueOnce({
        paymentStatus: "pending",
        orderNumber: "GEM-1530",
        totals: { total: 150.86 },
      })
      .mockResolvedValueOnce({ paymentStatus: "paid" });
    mocks.markOrderPaid.mockResolvedValue({
      ok: true,
      order: { id: "7", paymentStatus: "paid" },
      alreadyPaid: true,
    });

    const response = await status.handler(
      makeReq({ body: { confirmPayment: true }, update, findByID })
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true,
      message: "Payment already recorded",
    });
    expect(findByID).toHaveBeenCalledTimes(2);
    expect(update).not.toHaveBeenCalled();
  });

  it.each(["refunded", "failed"] as const)(
    "reports a %s order instead of confirming when markOrderPaid loses the claim",
    async (paymentStatus) => {
      const update = vi.fn();
      const findByID = vi
        .fn()
        .mockResolvedValueOnce({
          paymentStatus: "pending",
          orderNumber: "GEM-1530",
          totals: { total: 150.86 },
        })
        .mockResolvedValueOnce({ paymentStatus });
      mocks.markOrderPaid.mockResolvedValue({
        ok: true,
        order: { id: "7", paymentStatus },
        alreadyPaid: true,
      });

      const response = await status.handler(
        makeReq({ body: { confirmPayment: true }, update, findByID })
      );

      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({
        ok: false,
        message: `Cannot confirm payment: order is ${paymentStatus}`,
      });
      expect(findByID).toHaveBeenCalledTimes(2);
      expect(update).not.toHaveBeenCalled();
    }
  );

  it("returns 400 with markOrderPaid's error and persists nothing on failure", async () => {
    const update = vi.fn();
    const findByID = vi.fn().mockResolvedValue({
      paymentStatus: "pending",
      orderNumber: "GEM-1530",
      totals: { total: 150.86 },
    });
    mocks.markOrderPaid.mockResolvedValue({
      ok: false,
      error: "payment amount does not match order total",
    });

    const response = await status.handler(
      makeReq({ body: { confirmPayment: true }, update, findByID })
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      ok: false,
      message: "payment amount does not match order total",
    });
    expect(mocks.markOrderPaid).toHaveBeenCalledTimes(1);
    expect(update).not.toHaveBeenCalled();
  });

  it("returns 400 when the order does not exist", async () => {
    const update = vi.fn();
    const findByID = vi.fn().mockResolvedValue(null);

    const response = await status.handler(
      makeReq({ body: { confirmPayment: true }, update, findByID })
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      ok: false,
      message: "Order not found",
    });
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it("returns ok idempotently for an already-paid order without calling markOrderPaid", async () => {
    const update = vi.fn();
    const findByID = vi.fn().mockResolvedValue({ paymentStatus: "paid" });

    const response = await status.handler(
      makeReq({ body: { confirmPayment: true }, update, findByID })
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true,
      message: "Payment already recorded",
    });
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it.each(["refunded", "failed"] as const)(
    "returns a non-success response and persists nothing for a %s order",
    async (paymentStatus) => {
      const update = vi.fn();
      const findByID = vi.fn().mockResolvedValue({ paymentStatus });

      const response = await status.handler(
        makeReq({ body: { confirmPayment: true }, update, findByID })
      );

      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({
        ok: false,
        message: `Cannot confirm payment: order is ${paymentStatus}`,
      });
      expect(mocks.markOrderPaid).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
    }
  );

  it("never calls markOrderPaid for a job-status move", async () => {
    const update = vi.fn().mockResolvedValue({});

    const response = await status.handler(
      makeReq({ body: { jobStatus: "paid" }, update })
    );

    expect(response.status).toBe(200);
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
  });
});

describe("Orders collection config", () => {
  it("marks operatorPaymentConfirmed read-only in the admin", () => {
    const paymentCollapsible = Orders.fields.find(
      (field) =>
        "type" in field &&
        field.type === "collapsible" &&
        "label" in field &&
        field.label === "Payment"
    ) as
      | { fields?: Array<{ name?: string; admin?: { readOnly?: boolean } }> }
      | undefined;

    const field = paymentCollapsible?.fields?.find(
      (candidate) => candidate.name === "operatorPaymentConfirmed"
    );

    expect(field?.admin?.readOnly).toBe(true);
  });
});
