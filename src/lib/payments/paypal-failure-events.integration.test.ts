import { POST } from "@/app/api/payments/webhook/[provider]/route";
import {
  formatAttemptAmount,
  latestPaypalFailureEvent,
  paypalFailureTypeLabel,
} from "@/components/admin/order-payment-events-panel-helpers";
import { orderPaymentEventsEndpoints } from "@/payload/order-payment-events-endpoints";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * End-to-end audit trail for PayPal pending/denied captures, wired through the
 * real provider, webhook route, router normalize/record path, the operator
 * `GET /api/orders/:id/payment-events` endpoint and the admin panel selectors,
 * against an in-memory payload store.
 *
 * Goal: a pending or denied PayPal capture is persisted and visible to the
 * operator, never marks the order paid, and leaves the order payable so the
 * customer can retry.
 */

const mocks = vi.hoisted(() => ({
  getPayload: vi.fn(),
  markOrderPaid: vi.fn(),
}));

vi.mock("payload", async (importOriginal) => {
  const actual = await importOriginal<typeof import("payload")>();
  return { ...actual, getPayload: mocks.getPayload };
});

vi.mock("@/lib/payments/mark-order-paid", () => ({
  markOrderPaid: mocks.markOrderPaid,
}));

type OrderDoc = {
  id: number;
  orderNumber: string;
  paymentStatus: string;
  paymentProvider: string;
  paymentReference: string;
  totals: { subtotal: number; tax: number; shipping: number; total: number };
};

type PaymentEventRow = {
  id: number;
  provider: string;
  eventId: string;
  type?: string | null;
  status: string;
  orderId?: string | null;
  reference?: string | null;
  gross?: number | null;
  currency?: string | null;
  outcome?: string | null;
  receivedAt?: string;
};

const ORDERS = new Map<string, OrderDoc>();
let events: PaymentEventRow[] = [];
let nextEventId = 1;
let lastReceivedAt = 0;

function bumpReceivedAt(iso: string | undefined): string {
  const candidate = iso ? Date.parse(iso) : Date.now();
  const monotonic = Math.max(candidate, lastReceivedAt + 1);
  lastReceivedAt = monotonic;
  return new Date(monotonic).toISOString();
}

function matchesWhere(row: PaymentEventRow, where: Record<string, unknown>) {
  return Object.entries(where).every(([field, clause]) => {
    const expected = (clause as { equals?: unknown })?.equals;
    return (row as Record<string, unknown>)[field] === expected;
  });
}

/**
 * Minimal in-memory stand-in for the Payload local API, enforcing the
 * `(provider, eventId)` uniqueness that `recordPaymentEvent` relies on.
 */
function makePayload() {
  return {
    create: vi.fn(
      async (args: {
        collection: string;
        data: Partial<PaymentEventRow>;
      }) => {
        if (args.collection !== "payment-events") {
          throw new Error(`unexpected create: ${args.collection}`);
        }
        const duplicate = events.some(
          (row) =>
            row.provider === args.data.provider &&
            row.eventId === args.data.eventId
        );
        if (duplicate) {
          throw new Error("duplicate key value violates unique constraint");
        }
        const row: PaymentEventRow = {
          id: nextEventId++,
          provider: args.data.provider ?? "",
          eventId: args.data.eventId ?? "",
          type: args.data.type ?? null,
          status: args.data.status ?? "recorded",
          orderId: args.data.orderId ?? null,
          reference: args.data.reference ?? null,
          gross: args.data.gross ?? null,
          currency: args.data.currency ?? null,
          outcome: args.data.outcome ?? null,
          receivedAt: bumpReceivedAt(args.data.receivedAt),
        };
        events.push(row);
        return row;
      }
    ),
    find: vi.fn(
      async (args: {
        collection: string;
        where?: Record<string, unknown>;
        sort?: string;
        limit?: number;
      }) => {
        const where = args.where ?? {};
        let docs = events.filter((row) => matchesWhere(row, where));
        if (args.sort === "-receivedAt") {
          docs = [...docs].sort((a, b) =>
            (b.receivedAt ?? "").localeCompare(a.receivedAt ?? "")
          );
        }
        if (typeof args.limit === "number") docs = docs.slice(0, args.limit);
        return { docs };
      }
    ),
    update: vi.fn(
      async (args: {
        collection: string;
        id: number;
        data: Partial<PaymentEventRow>;
      }) => {
        const row = events.find((candidate) => candidate.id === args.id);
        if (!row) throw new Error("not found");
        Object.assign(row, args.data);
        return row;
      }
    ),
    findByID: vi.fn(async (args: { collection: string; id: string }) => {
      if (args.collection !== "orders") {
        throw new Error(`unexpected findByID: ${args.collection}`);
      }
      return ORDERS.get(String(args.id)) ?? null;
    }),
  };
}

const TRANSMISSION_HEADERS: Record<string, string> = {
  "paypal-transmission-id": "tx-1",
  "paypal-transmission-time": "2026-01-01T00:00:00Z",
  "paypal-transmission-sig": "sig-1",
  "paypal-cert-url": "https://api.paypal.com/v1/certs/cert.pem",
  "paypal-auth-algo": "SHA256withRSA",
};

function paypalCaptureEvent(
  eventType: "PAYMENT.CAPTURE.PENDING" | "PAYMENT.CAPTURE.DENIED",
  overrides: { id: string; captureId: string }
) {
  return {
    id: overrides.id,
    event_type: eventType,
    resource: {
      id: overrides.captureId,
      custom_id: "42",
      invoice_id: "GEM-1530",
      status: eventType === "PAYMENT.CAPTURE.PENDING" ? "PENDING" : "DENIED",
      amount: { currency_code: "CAD", value: "150.86" },
    },
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

function postToRoute(event: unknown) {
  const headers = new Headers(TRANSMISSION_HEADERS);
  const request = new Request("http://localhost/api/payments/webhook/paypal", {
    method: "POST",
    headers,
    body: JSON.stringify(event),
  });
  return POST(request, {
    params: Promise.resolve({ provider: "paypal" }),
  });
}

type HandlerReq = Parameters<
  (typeof orderPaymentEventsEndpoints)[number]["handler"]
>[0];

async function readOperatorPanel(orderId = "42") {
  const endpoint = orderPaymentEventsEndpoints.find(
    (candidate) => candidate.path === "/:id/payment-events"
  );
  if (!endpoint) throw new Error("missing operator payment-events endpoint");
  const response = await endpoint.handler({
    routeParams: { id: orderId },
    user: { collection: "users", role: "operator" },
    payload: makePayload(),
  } as unknown as HandlerReq);
  const body = (await response.json()) as {
    ok: boolean;
    events: PaymentEventRow[];
  };
  return { status: response.status, body };
}

beforeEach(() => {
  vi.clearAllMocks();
  ORDERS.clear();
  ORDERS.set("42", {
    id: 42,
    orderNumber: "GEM-1530",
    paymentStatus: "pending",
    paymentProvider: "paypal",
    paymentReference: "ORDER-1",
    totals: { subtotal: 133.5, tax: 17.36, shipping: 0, total: 150.86 },
  });
  events = [];
  nextEventId = 1;
  lastReceivedAt = 0;

  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith("/v1/oauth2/token")) {
        return jsonResponse({ access_token: "A21_test_access_token" });
      }
      if (url.endsWith("/v1/notifications/verify-webhook-signature")) {
        return jsonResponse({ verification_status: "SUCCESS" });
      }
      throw new Error(`unexpected fetch: ${url}`);
    })
  );
  vi.stubEnv("PAYPAL_CLIENT_ID", "paypal_client_id");
  vi.stubEnv("PAYPAL_CLIENT_SECRET", "paypal_client_secret");
  vi.stubEnv("PAYPAL_WEBHOOK_ID", "WH-WEBHOOK-ID-1");
  vi.stubEnv("PAYPAL_ENVIRONMENT", "sandbox");
  vi.stubEnv("PAYPAL_PAYMENTS_ENABLED", "");
  vi.stubEnv("PAYMENTS_ENABLED", "");
  mocks.getPayload.mockResolvedValue(makePayload());
  mocks.markOrderPaid.mockImplementation(async (orderId: string | number) => {
    const order = ORDERS.get(String(orderId));
    if (order) order.paymentStatus = "paid";
    return { ok: true, order, alreadyPaid: false };
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("PayPal pending/denied capture audit trail", () => {
  it("persists pending and denied captures, surfaces them to operators, never marks paid, and leaves the order retryable", async () => {
    const pendingResponse = await postToRoute(
      paypalCaptureEvent("PAYMENT.CAPTURE.PENDING", {
        id: "WH-PENDING-1",
        captureId: "CAP-PENDING-1",
      })
    );
    expect(pendingResponse.status).toBe(200);

    const deniedResponse = await postToRoute(
      paypalCaptureEvent("PAYMENT.CAPTURE.DENIED", {
        id: "WH-DENIED-1",
        captureId: "CAP-DENIED-1",
      })
    );
    expect(deniedResponse.status).toBe(200);

    // Persisted audit rows carry identity, capture reference, amount/currency,
    // outcome and the terminal non-paid `recorded` status.
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({
      provider: "paypal",
      eventId: "WH-PENDING-1",
      type: "PAYMENT.CAPTURE.PENDING",
      orderId: "42",
      reference: "CAP-PENDING-1",
      gross: 150.86,
      currency: "cad",
      outcome: "ignored",
      status: "recorded",
    });
    expect(events[1]).toMatchObject({
      provider: "paypal",
      eventId: "WH-DENIED-1",
      type: "PAYMENT.CAPTURE.DENIED",
      orderId: "42",
      reference: "CAP-DENIED-1",
      gross: 150.86,
      currency: "cad",
      outcome: "failed",
      status: "recorded",
    });

    // The order was never marked paid and nothing rewrote its payment state.
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
    expect(ORDERS.get("42")).toMatchObject({
      paymentStatus: "pending",
      paymentProvider: "paypal",
      paymentReference: "ORDER-1",
    });

    // Operator visibility: the guarded endpoint returns both attempts newest
    // first and the admin panel selects the latest as the surfaced attempt.
    const panel = await readOperatorPanel();
    expect(panel.status).toBe(200);
    expect(panel.body.ok).toBe(true);
    expect(panel.body.events.map((row) => row.eventId)).toEqual([
      "WH-DENIED-1",
      "WH-PENDING-1",
    ]);
    const latest = latestPaypalFailureEvent(panel.body.events);
    expect(latest?.eventId).toBe("WH-DENIED-1");
    expect(paypalFailureTypeLabel(latest?.type, latest?.outcome)).toBe(
      "Capture denied"
    );
    expect(latest && formatAttemptAmount(latest)).toBe("150.86 CAD");
  });

  it("shows a pending-only attempt to operators as 'Capture pending'", async () => {
    const response = await postToRoute(
      paypalCaptureEvent("PAYMENT.CAPTURE.PENDING", {
        id: "WH-PENDING-ONLY",
        captureId: "CAP-PENDING-ONLY",
      })
    );
    expect(response.status).toBe(200);

    const panel = await readOperatorPanel();
    expect(panel.body.events).toHaveLength(1);
    const latest = latestPaypalFailureEvent(panel.body.events);
    expect(paypalFailureTypeLabel(latest?.type, latest?.outcome)).toBe(
      "Capture pending"
    );
    expect(latest && formatAttemptAmount(latest)).toBe("150.86 CAD");
    expect(latest?.reference).toBe("CAP-PENDING-ONLY");
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
    expect(ORDERS.get("42")?.paymentStatus).toBe("pending");
  });

  it("dedupes a replayed pending delivery without a second row or a paid mutation", async () => {
    const event = paypalCaptureEvent("PAYMENT.CAPTURE.PENDING", {
      id: "WH-PENDING-DUP",
      captureId: "CAP-PENDING-DUP",
    });

    expect((await postToRoute(event)).status).toBe(200);
    expect((await postToRoute(event)).status).toBe(200);

    expect(events).toHaveLength(1);
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
    expect(ORDERS.get("42")?.paymentStatus).toBe("pending");
  });

  it("still marks the order paid on a verified completed capture (audit rows do not block the paid path)", async () => {
    await postToRoute(
      paypalCaptureEvent("PAYMENT.CAPTURE.PENDING", {
        id: "WH-PENDING-BEFORE-PAID",
        captureId: "CAP-PENDING-BEFORE-PAID",
      })
    );
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();

    const completed = await postToRoute({
      id: "WH-COMPLETED-1",
      event_type: "PAYMENT.CAPTURE.COMPLETED",
      resource: {
        id: "CAP-COMPLETED-1",
        custom_id: "42",
        invoice_id: "GEM-1530",
        status: "COMPLETED",
        amount: { currency_code: "CAD", value: "150.86" },
      },
    });

    expect(completed.status).toBe(200);
    expect(mocks.markOrderPaid).toHaveBeenCalledTimes(1);
    expect(ORDERS.get("42")?.paymentStatus).toBe("paid");
  });
});
