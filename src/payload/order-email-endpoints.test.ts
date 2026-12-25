// @vitest-environment node
import type { Client, Order } from "@/payload-types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  sendEmail: vi.fn(),
}));

vi.mock("@/lib/emails/resend-client", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/emails/resend-client")>();
  return { ...actual, sendEmail: mocks.sendEmail };
});

import { EMAIL_TYPES } from "@/lib/emails";
import { orderEmailEndpoints } from "./order-email-endpoints";

const originalEnv = { ...process.env };

type HandlerReq = Parameters<
  (typeof orderEmailEndpoints)[number]["handler"]
>[0];

function endpoint(method: "get" | "post") {
  const found = orderEmailEndpoints.find(
    (candidate) =>
      candidate.method === method &&
      (method === "get"
        ? candidate.path === "/:id/emails"
        : candidate.path === "/:id/emails/:type/resend")
  );
  if (!found) throw new Error(`missing ${method} email endpoint`);
  return found;
}

const CLIENT = {
  id: 42,
  name: "Harbourline Coffee Roasters",
  email: "amina@harbourline.example",
  contacts: [{ name: "Amina Okonkwo", email: "amina@harbourline.example" }],
} as unknown as Client;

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
  type,
  user = { collection: "users", role: "operator" },
  body = {},
  order = makeOrder(),
  client = CLIENT,
  logRow,
}: {
  id?: string | number;
  type?: string;
  user?: User;
  body?: unknown;
  order?: Order | null;
  client?: Client | null;
  logRow?: { id: number; attempts?: number; status?: string } | null;
} = {}) {
  const findByID = vi.fn(async (options: { collection: string }) => {
    if (options.collection === "orders") return order;
    if (options.collection === "clients") return client;
    return null;
  });
  const defaultRow = {
    id: 55,
    type: "order-confirmation",
    status: "skipped",
    recipient: "old@harbourline.example",
    subject: "Order GEM-1530 received",
    sentAt: null,
    attempts: 1,
    error: "no valid recipient email on file",
    updatedAt: "2026-12-23T10:00:00.000Z",
  };
  const rows =
    logRow === undefined ? [defaultRow] : logRow === null ? [] : [logRow];
  const find = vi.fn(async (options: { collection: string }) => {
    if (options.collection === "email-log") return { docs: rows };
    return { docs: [] };
  });
  const create = vi.fn(async () => ({ id: 77 }));
  const update = vi.fn(async (options: { id: number | string }) => ({
    id: options.id,
  }));
  const count = vi.fn(async () => ({ totalDocs: 1 }));
  const payload = {
    findByID,
    find,
    create,
    update,
    count,
    logger: { info: vi.fn(), warn: vi.fn() },
  };
  return {
    routeParams: type === undefined ? { id } : { id, type },
    user,
    payload,
    json: vi.fn().mockResolvedValue(body),
  } as unknown as HandlerReq;
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env = {
    ...originalEnv,
    RESEND_API_KEY: "re_test_key_123456",
    ORDER_EMAILS_ENABLED: "",
    PAYLOAD_SERVER_URL: "https://gemprint.ca",
  };
  mocks.sendEmail.mockResolvedValue({ ok: true, providerId: "msg_1" });
});

afterEach(() => {
  process.env = { ...originalEnv };
});

describe("GET /api/orders/:id/emails", () => {
  const list = endpoint("get");

  it("rejects anonymous and customer callers with 401", async () => {
    const anonymous = await list.handler(makeReq({ user: null }));
    expect(anonymous.status).toBe(401);
    const customer = await list.handler(
      makeReq({ user: { collection: "customers" } })
    );
    expect(customer.status).toBe(401);
  });

  it("returns the order's email-log rows for an operator", async () => {
    const response = await list.handler(makeReq());

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual({
      ok: true,
      emails: [
        {
          id: 55,
          type: "order-confirmation",
          status: "skipped",
          recipient: "old@harbourline.example",
          subject: "Order GEM-1530 received",
          sentAt: null,
          attempts: 1,
          error: "no valid recipient email on file",
          updatedAt: "2026-12-23T10:00:00.000Z",
        },
      ],
    });
  });

  it("queries email-log scoped to the numeric order id", async () => {
    const req = makeReq();
    await list.handler(req);
    const payload = (
      req as unknown as { payload: { find: ReturnType<typeof vi.fn> } }
    ).payload;
    expect(payload.find).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: "email-log",
        where: { order: { equals: 1530 } },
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

describe("POST /api/orders/:id/emails/:type/resend", () => {
  const resend = endpoint("post");

  it("rejects anonymous and customer callers with 401", async () => {
    const anonymous = await resend.handler(makeReq({ user: null }));
    expect(anonymous.status).toBe(401);
    const customer = await resend.handler(
      makeReq({ user: { collection: "customers" } })
    );
    expect(customer.status).toBe(401);
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it("rejects an unknown email type with 400 before sending", async () => {
    const response = await resend.handler(makeReq({ type: "refund-receipt" }));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ ok: false });
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it("derives the Expected one of message from EMAIL_TYPES exactly", async () => {
    const response = await resend.handler(makeReq({ type: "refund-receipt" }));
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.message).toBe(
      `Unknown email type: "refund-receipt". Expected one of: ${EMAIL_TYPES.join(", ")}.`
    );
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it("returns 400 with a clear message when the client has no valid email", async () => {
    const response = await resend.handler(
      makeReq({
        type: "order-confirmation",
        client: {
          id: 42,
          name: "No Email Co",
          email: null,
          contacts: [],
        } as unknown as Client,
      })
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      ok: false,
      message: "No email address on file for this client",
    });
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it("sends for a manual order confirmation and updates the existing log row (attempts + 1)", async () => {
    const req = makeReq({
      type: "order-confirmation",
      logRow: { id: 55, attempts: 1 },
    });

    const response = await resend.handler(req);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true,
      message: "Order confirmation sent to amina@harbourline.example",
    });
    expect(mocks.sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ to: "amina@harbourline.example" })
    );
    const { update, create } = (
      req as unknown as {
        payload: {
          update: ReturnType<typeof vi.fn>;
          create: ReturnType<typeof vi.fn>;
        };
      }
    ).payload;
    // Existing row updated in place — never a duplicate insert.
    expect(create).not.toHaveBeenCalled();
    expect(update.mock.calls[0][0]).toMatchObject({
      collection: "email-log",
      id: 55,
      data: expect.objectContaining({
        type: "order-confirmation",
        attempts: 2,
        status: "pending",
      }),
    });
    expect(update.mock.calls[1][0]).toMatchObject({
      collection: "email-log",
      id: 55,
      data: expect.objectContaining({ status: "sent", providerId: "msg_1" }),
    });
  });

  it("returns 502 and records the failed row when the provider send fails", async () => {
    mocks.sendEmail.mockResolvedValue({
      ok: false,
      error: "provider rejected https://wave.example/pdf?token=secret",
    });
    const req = makeReq({
      type: "order-confirmation",
      logRow: { id: 55, attempts: 1 },
    });

    const response = await resend.handler(req);

    expect(response.status).toBe(502);
    const body = await response.json();
    expect(body.ok).toBe(false);
    expect(body.message).not.toContain("wave.example");
    expect(body.message).not.toContain("secret");
    const { update } = (
      req as unknown as { payload: { update: ReturnType<typeof vi.fn> } }
    ).payload;
    const finalUpdate = update.mock.calls.at(-1)?.[0] as {
      data: { status: string; error: string };
    };
    expect(finalUpdate.data.status).toBe("failed");
    expect(finalUpdate.data.error).not.toContain("secret");
  });

  it("returns 503 without throwing when ORDER_EMAILS_ENABLED is off", async () => {
    process.env.ORDER_EMAILS_ENABLED = "false";
    const response = await resend.handler(
      makeReq({ type: "order-confirmation" })
    );

    expect(response.status).toBe(503);
    const body = await response.json();
    expect(body.ok).toBe(false);
    expect(body.message).toContain("ORDER_EMAILS_ENABLED");
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it("returns 503 without throwing when RESEND_API_KEY is missing", async () => {
    process.env.RESEND_API_KEY = "";
    const response = await resend.handler(
      makeReq({ type: "order-confirmation" })
    );

    expect(response.status).toBe(503);
    const body = await response.json();
    expect(body.ok).toBe(false);
    expect(body.message).toContain("RESEND_API_KEY");
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it("accepts the type from the JSON body as a fallback", async () => {
    const req = makeReq({
      type: undefined,
      body: { type: "invoice-ready" },
      logRow: { id: 55, attempts: 2 },
    });
    const response = await resend.handler(req);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true });
    expect(mocks.sendEmail).toHaveBeenCalledTimes(1);
  });
});
