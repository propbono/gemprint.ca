import { markOrderPaid } from "@/lib/payments/mark-order-paid";
import {
  markPaymentEventApplied,
  recordPaymentEvent,
} from "@/lib/payments/payment-events";
import type { Order } from "@/payload-types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

vi.mock("@/lib/payments/mark-order-paid", () => ({
  markOrderPaid: vi.fn(),
}));
vi.mock("@/lib/payments/payment-events", () => ({
  recordPaymentEvent: vi.fn(),
  markPaymentEventApplied: vi.fn(),
}));

const payloadMocks = vi.hoisted(() => ({
  getPayload: vi.fn(),
}));
vi.mock("payload", async (importOriginal) => {
  const actual = await importOriginal<typeof import("payload")>();
  return { ...actual, getPayload: payloadMocks.getPayload };
});

const ACCESS_TOKEN = "A21_test_access_token";

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

const TRANSMISSION_HEADERS: Record<string, string> = {
  "paypal-transmission-id": "tx-1",
  "paypal-transmission-time": "2026-01-01T00:00:00Z",
  "paypal-transmission-sig": "sig-1",
  "paypal-cert-url": "https://api.paypal.com/v1/certs/cert.pem",
  "paypal-auth-algo": "SHA256withRSA",
};

function paypalEvent(overrides: Record<string, unknown> = {}) {
  return {
    id: "WH-EVT-1",
    event_type: "PAYMENT.CAPTURE.COMPLETED",
    resource: {
      id: "CAP-1",
      custom_id: "42",
      invoice_id: "GEM-1530",
      status: "COMPLETED",
      amount: { currency_code: "CAD", value: "150.86" },
    },
    ...overrides,
  };
}

function approvedEvent(overrides: Record<string, unknown> = {}) {
  return {
    id: "WH-APPROVED-1",
    event_type: "CHECKOUT.ORDER.APPROVED",
    resource: {
      id: "ORDER-1",
      status: "APPROVED",
      purchase_units: [
        {
          custom_id: "42",
          invoice_id: "GEM-1530",
          amount: { currency_code: "CAD", value: "150.86" },
        },
      ],
    },
    ...overrides,
  };
}

function makeRequest(
  event: unknown = paypalEvent(),
  omit: string[] = []
): Request {
  const headers = new Headers();
  for (const [key, value] of Object.entries(TRANSMISSION_HEADERS)) {
    if (omit.includes(key)) continue;
    headers.set(key, value);
  }
  return new Request("http://localhost/api/payments/webhook/paypal", {
    method: "POST",
    headers,
    body: JSON.stringify(event),
  });
}

function post(event: unknown = paypalEvent(), omit: string[] = []) {
  return POST(makeRequest(event, omit), {
    params: Promise.resolve({ provider: "paypal" }),
  });
}

let verifyStatus = "SUCCESS";
let fetchMock: ReturnType<typeof vi.fn>;
let findByIDMock: ReturnType<typeof vi.fn>;
let findMock: ReturnType<typeof vi.fn>;

const ORDER_DOC = {
  id: 42,
  orderNumber: "GEM-1530",
  paymentStatus: "pending",
  paymentProvider: "paypal",
  paymentReference: "ORDER-1",
  totals: { subtotal: 133.5, tax: 17.36, shipping: 0, total: 150.86 },
};

function approvedOrderBody(overrides: Record<string, unknown> = {}) {
  return {
    id: "ORDER-1",
    status: "APPROVED",
    purchase_units: [
      {
        custom_id: "42",
        invoice_id: "GEM-1530",
        amount: { currency_code: "CAD", value: "150.86" },
        payments: { captures: [] },
      },
    ],
    ...overrides,
  };
}

function completedOrderBody(overrides: Record<string, unknown> = {}) {
  return {
    id: "ORDER-1",
    status: "COMPLETED",
    purchase_units: [
      {
        custom_id: "42",
        invoice_id: "GEM-1530",
        payments: {
          captures: [
            {
              id: "CAP-APPROVED-1",
              status: "COMPLETED",
              amount: { currency_code: "CAD", value: "150.86" },
            },
          ],
        },
      },
    ],
    ...overrides,
  };
}

function mockApprovedFetch(
  options: {
    initialOrder?: unknown;
    refreshedOrder?: unknown;
    captureStatus?: number;
    captureBody?: unknown;
  } = {}
): void {
  let gets = 0;
  const routes: Array<{
    match: (url: string, init?: RequestInit) => boolean;
    respond: () => Response;
  }> = [
    {
      match: (url) => url.endsWith("/v1/oauth2/token"),
      respond: () => jsonResponse({ access_token: ACCESS_TOKEN }),
    },
    {
      match: (url) =>
        url.endsWith("/v1/notifications/verify-webhook-signature"),
      respond: () => jsonResponse({ verification_status: verifyStatus }),
    },
    {
      match: (url, init) =>
        url.endsWith("/v2/checkout/orders/ORDER-1") &&
        (init?.method ?? "GET") === "GET",
      respond: () => {
        gets += 1;
        return jsonResponse(
          gets === 1
            ? (options.initialOrder ?? approvedOrderBody())
            : (options.refreshedOrder ?? completedOrderBody())
        );
      },
    },
    {
      match: (url) => url.endsWith("/v2/checkout/orders/ORDER-1/capture"),
      respond: () =>
        jsonResponse(
          options.captureBody ?? completedOrderBody(),
          options.captureStatus ?? 201
        ),
    },
  ];
  fetchMock.mockImplementation(
    async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const route = routes.find((candidate) => candidate.match(url, init));
      if (!route) throw new Error(`unexpected fetch: ${url}`);
      return route.respond();
    }
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  verifyStatus = "SUCCESS";
  fetchMock = vi.fn(
    async (input: string | URL | Request): Promise<Response> => {
      const url = String(input);
      if (url.endsWith("/v1/oauth2/token")) {
        return jsonResponse({ access_token: ACCESS_TOKEN });
      }
      if (url.endsWith("/v1/notifications/verify-webhook-signature")) {
        return jsonResponse({ verification_status: verifyStatus });
      }
      throw new Error(`unexpected fetch: ${url}`);
    }
  );
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("PAYPAL_CLIENT_ID", "paypal_client_id");
  vi.stubEnv("PAYPAL_CLIENT_SECRET", "paypal_client_secret");
  vi.stubEnv("PAYPAL_WEBHOOK_ID", "WH-WEBHOOK-ID-1");
  vi.stubEnv("PAYPAL_ENVIRONMENT", "sandbox");
  vi.stubEnv("PAYPAL_PAYMENTS_ENABLED", "");
  vi.stubEnv("PAYMENTS_ENABLED", "");
  findByIDMock = vi.fn(async () => ORDER_DOC);
  findMock = vi.fn(async () => ({ docs: [ORDER_DOC] }));
  payloadMocks.getPayload.mockResolvedValue({
    findByID: findByIDMock,
    find: findMock,
  });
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
  vi.unstubAllGlobals();
});

describe("POST /api/payments/webhook/paypal", () => {
  it("marks the order paid for a verified capture-completed event", async () => {
    const response = await post();

    expect(response.status).toBe(200);
    expect(markOrderPaid).toHaveBeenCalledTimes(1);
    const [orderId, input] = vi.mocked(markOrderPaid).mock.calls[0];
    expect(orderId).toBe("42");
    expect(input).toMatchObject({
      provider: "paypal",
      reference: "CAP-1",
      gross: 150.86,
      currency: "cad",
    });
    expect(recordPaymentEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: "paypal",
        eventId: "WH-EVT-1",
        orderId: "42",
        type: "PAYMENT.CAPTURE.COMPLETED",
      })
    );
  });

  it("returns 400 when transmission headers are missing and does not call PayPal", async () => {
    const response = await post(paypalEvent(), ["paypal-transmission-sig"]);

    expect(response.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(markOrderPaid).not.toHaveBeenCalled();
    expect(recordPaymentEvent).not.toHaveBeenCalled();
  });

  it("returns 400 when PayPal rejects the signature", async () => {
    verifyStatus = "FAILURE";

    const response = await post();

    expect(response.status).toBe(400);
    expect(markOrderPaid).not.toHaveBeenCalled();
    expect(recordPaymentEvent).not.toHaveBeenCalled();
  });

  it("returns 500 and keeps the claim when the capture amount mismatches", async () => {
    vi.mocked(markOrderPaid).mockResolvedValue({
      ok: false,
      error: "payment amount does not match order total",
    });

    const response = await post();

    expect(response.status).toBe(500);
    expect(recordPaymentEvent).toHaveBeenCalledTimes(1);
    expect(markPaymentEventApplied).not.toHaveBeenCalled();
  });

  it("returns 500 and keeps the claim when the capture currency is not CAD", async () => {
    const event = paypalEvent({
      resource: {
        id: "CAP-1",
        custom_id: "42",
        invoice_id: "GEM-1530",
        status: "COMPLETED",
        amount: { currency_code: "USD", value: "150.86" },
      },
    });
    vi.mocked(markOrderPaid).mockResolvedValue({
      ok: false,
      error: "payment currency does not match order currency",
    });

    const response = await post(event);

    expect(response.status).toBe(500);
    const [, input] = vi.mocked(markOrderPaid).mock.calls[0];
    expect(input.currency).toBe("usd");
    expect(recordPaymentEvent).toHaveBeenCalledTimes(1);
    expect(markPaymentEventApplied).not.toHaveBeenCalled();
  });

  it("answers 200 and marks nothing for a replayed event", async () => {
    vi.mocked(markOrderPaid).mockResolvedValue({
      ok: true,
      order: {} as Order,
      alreadyPaid: true,
    });
    vi.mocked(recordPaymentEvent).mockResolvedValue({
      isNew: false,
      id: 1,
      status: "applied",
    });

    const response = await post();

    expect(response.status).toBe(200);
    expect(recordPaymentEvent).toHaveBeenCalledTimes(1);
  });

  it("answers 200 and ignores an unhandled event type", async () => {
    const response = await post(
      paypalEvent({ id: "WH-EVT-2", event_type: "CHECKOUT.ORDER.APPROVED" })
    );

    expect(response.status).toBe(200);
    expect(markOrderPaid).not.toHaveBeenCalled();
    expect(recordPaymentEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: "paypal",
        eventId: "WH-EVT-2",
        type: "CHECKOUT.ORDER.APPROVED",
      })
    );
  });

  it("answers 200 and ignores a foreign capture without our order id", async () => {
    const response = await post(
      paypalEvent({
        id: "WH-EVT-3",
        resource: {
          id: "CAP-9",
          custom_id: "not-our-order",
          amount: { currency_code: "CAD", value: "10.00" },
        },
      })
    );

    expect(response.status).toBe(200);
    expect(markOrderPaid).not.toHaveBeenCalled();
    expect(recordPaymentEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: "paypal",
        eventId: "WH-EVT-3",
        orderId: null,
      })
    );
  });

  it("returns 404 when the PayPal rail is disabled", async () => {
    vi.stubEnv("PAYPAL_CLIENT_ID", "");
    vi.stubEnv("PAYPAL_CLIENT_SECRET", "");

    const response = await post();

    expect(response.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(markOrderPaid).not.toHaveBeenCalled();
  });
});

describe("POST /api/payments/webhook/paypal — CHECKOUT.ORDER.APPROVED server capture", () => {
  it("verifies, captures the approved order server-side and marks it paid", async () => {
    mockApprovedFetch();

    const response = await post(approvedEvent());

    expect(response.status).toBe(200);
    expect(findByIDMock).toHaveBeenCalledWith(
      expect.objectContaining({ collection: "orders", id: "42" })
    );
    expect(markOrderPaid).toHaveBeenCalledTimes(1);
    const [orderId, input] = vi.mocked(markOrderPaid).mock.calls[0];
    expect(orderId).toBe("42");
    expect(input).toMatchObject({
      provider: "paypal",
      reference: "CAP-APPROVED-1",
      gross: 150.86,
      currency: "cad",
    });
    const captureCall = fetchMock.mock.calls.find(([url]) =>
      String(url).endsWith("/capture")
    );
    expect(captureCall?.[1]?.method).toBe("POST");
    expect(captureCall?.[1]?.headers["PayPal-Request-Id"]).toBe("capture-42");
    expect(recordPaymentEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: "paypal",
        eventId: "WH-APPROVED-1",
        orderId: "42",
        type: "CHECKOUT.ORDER.APPROVED",
      })
    );
  });

  it("handles an already-captured order on the capture race (422 ORDER_ALREADY_CAPTURED)", async () => {
    mockApprovedFetch({
      captureStatus: 422,
      captureBody: {
        name: "UNPROCESSABLE_ENTITY",
        details: [{ issue: "ORDER_ALREADY_CAPTURED" }],
      },
    });

    const response = await post(approvedEvent());

    expect(response.status).toBe(200);
    expect(markOrderPaid).toHaveBeenCalledWith(
      "42",
      expect.objectContaining({
        reference: "CAP-APPROVED-1",
        gross: 150.86,
        currency: "cad",
      })
    );
  });

  it("marks paid without re-capturing when the order is already COMPLETED", async () => {
    mockApprovedFetch({ initialOrder: completedOrderBody() });

    const response = await post(approvedEvent());

    expect(response.status).toBe(200);
    expect(
      fetchMock.mock.calls.some(([url]) => String(url).endsWith("/capture"))
    ).toBe(false);
    expect(markOrderPaid).toHaveBeenCalledWith(
      "42",
      expect.objectContaining({ reference: "CAP-APPROVED-1", gross: 150.86 })
    );
  });

  it("returns a retryable 500 when the capture fails transiently", async () => {
    mockApprovedFetch({
      captureStatus: 500,
      captureBody: { name: "INTERNAL_SERVER_ERROR" },
    });

    const response = await post(approvedEvent());

    expect(response.status).toBe(500);
    expect(markOrderPaid).not.toHaveBeenCalled();
    expect(recordPaymentEvent).not.toHaveBeenCalled();
  });

  it("returns a retryable 500 when the capture is rate-limited", async () => {
    mockApprovedFetch({
      captureStatus: 429,
      captureBody: { name: "RATE_LIMIT_REACHED" },
    });

    const response = await post(approvedEvent());

    expect(response.status).toBe(500);
    expect(markOrderPaid).not.toHaveBeenCalled();
    expect(recordPaymentEvent).not.toHaveBeenCalled();
  });

  it("records a permanently declined capture as a failed attempt without marking paid", async () => {
    mockApprovedFetch({
      captureStatus: 422,
      captureBody: {
        name: "UNPROCESSABLE_ENTITY",
        details: [{ issue: "TRANSACTION_REFUSED" }],
      },
    });

    const response = await post(approvedEvent());

    expect(response.status).toBe(200);
    expect(markOrderPaid).not.toHaveBeenCalled();
    expect(recordPaymentEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: "paypal",
        eventId: "WH-APPROVED-1",
        type: "CHECKOUT.ORDER.APPROVED",
        orderId: "42",
        reference: "ORDER-1",
        gross: 150.86,
        currency: "cad",
        outcome: "failed",
        status: "recorded",
      })
    );
  });

  it("records a denied capture with its capture id and amount as a terminal non-paid event", async () => {
    const response = await post(
      paypalEvent({
        id: "WH-DENIED-1",
        event_type: "PAYMENT.CAPTURE.DENIED",
        resource: {
          id: "CAP-DENIED-1",
          custom_id: "42",
          invoice_id: "GEM-1530",
          status: "DENIED",
          amount: { currency_code: "CAD", value: "150.86" },
        },
      })
    );

    expect(response.status).toBe(200);
    expect(markOrderPaid).not.toHaveBeenCalled();
    expect(recordPaymentEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: "paypal",
        eventId: "WH-DENIED-1",
        type: "PAYMENT.CAPTURE.DENIED",
        orderId: "42",
        reference: "CAP-DENIED-1",
        gross: 150.86,
        currency: "cad",
        outcome: "failed",
        status: "recorded",
      })
    );
  });

  it("answers 200 and ignores without capturing when the approved amount mismatches", async () => {
    mockApprovedFetch({
      initialOrder: approvedOrderBody({
        purchase_units: [
          {
            custom_id: "42",
            invoice_id: "GEM-1530",
            amount: { currency_code: "CAD", value: "999.99" },
            payments: { captures: [] },
          },
        ],
      }),
    });

    const response = await post(approvedEvent());

    expect(response.status).toBe(200);
    expect(
      fetchMock.mock.calls.some(([url]) => String(url).endsWith("/capture"))
    ).toBe(false);
    expect(markOrderPaid).not.toHaveBeenCalled();
    expect(recordPaymentEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: "paypal",
        eventId: "WH-APPROVED-1",
        type: "CHECKOUT.ORDER.APPROVED",
      })
    );
  });

  it("answers 200 and ignores without capturing when the order is not APPROVED", async () => {
    mockApprovedFetch({
      initialOrder: approvedOrderBody({ status: "CREATED" }),
    });

    const response = await post(approvedEvent());

    expect(response.status).toBe(200);
    expect(
      fetchMock.mock.calls.some(([url]) => String(url).endsWith("/capture"))
    ).toBe(false);
    expect(markOrderPaid).not.toHaveBeenCalled();
    expect(recordPaymentEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: "paypal",
        eventId: "WH-APPROVED-1",
        type: "CHECKOUT.ORDER.APPROVED",
      })
    );
  });

  it("returns 400 for an invalid signature and never captures", async () => {
    verifyStatus = "FAILURE";
    mockApprovedFetch();

    const response = await post(approvedEvent());

    expect(response.status).toBe(400);
    expect(
      fetchMock.mock.calls.some(([url]) => String(url).endsWith("/capture"))
    ).toBe(false);
    expect(markOrderPaid).not.toHaveBeenCalled();
    expect(recordPaymentEvent).not.toHaveBeenCalled();
  });

  it("answers 200 on a replay without re-capturing or double-marking", async () => {
    mockApprovedFetch({ initialOrder: completedOrderBody() });
    vi.mocked(markOrderPaid).mockResolvedValue({
      ok: true,
      order: {} as Order,
      alreadyPaid: true,
    });
    vi.mocked(recordPaymentEvent).mockResolvedValue({
      isNew: false,
      id: 1,
      status: "applied",
    });

    const response = await post(approvedEvent());

    expect(response.status).toBe(200);
    expect(
      fetchMock.mock.calls.some(([url]) => String(url).endsWith("/capture"))
    ).toBe(false);
    expect(markOrderPaid).not.toHaveBeenCalled();
    expect(recordPaymentEvent).toHaveBeenCalledTimes(1);
  });

  it("answers 200 and ignores a foreign approved order", async () => {
    mockApprovedFetch();
    findMock.mockResolvedValue({ docs: [] });

    const response = await post(
      approvedEvent({
        id: "WH-APPROVED-FOREIGN",
        resource: {
          id: "ORDER-FOREIGN",
          status: "APPROVED",
          purchase_units: [
            { custom_id: "someone-else", invoice_id: "OTHER-INV-1" },
          ],
        },
      })
    );

    expect(response.status).toBe(200);
    expect(markOrderPaid).not.toHaveBeenCalled();
    expect(
      fetchMock.mock.calls.some(([url]) => String(url).endsWith("/capture"))
    ).toBe(false);
    expect(recordPaymentEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: "paypal",
        eventId: "WH-APPROVED-FOREIGN",
        orderId: null,
        type: "CHECKOUT.ORDER.APPROVED",
      })
    );
  });

  it("answers 200 and ignores an approved order with no Gemprint identity", async () => {
    mockApprovedFetch();

    const response = await post(
      approvedEvent({
        id: "WH-APPROVED-NOMETA",
        resource: { id: "ORDER-NOMETA", status: "APPROVED" },
      })
    );

    expect(response.status).toBe(200);
    expect(payloadMocks.getPayload).not.toHaveBeenCalled();
    expect(markOrderPaid).not.toHaveBeenCalled();
    expect(recordPaymentEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        eventId: "WH-APPROVED-NOMETA",
        type: "CHECKOUT.ORDER.APPROVED",
      })
    );
  });

  it("answers 200 and ignores an approved order whose Gemprint order is missing", async () => {
    mockApprovedFetch();
    findByIDMock.mockResolvedValue(null);

    const response = await post(approvedEvent({ id: "WH-APPROVED-MISSING" }));

    expect(response.status).toBe(200);
    expect(markOrderPaid).not.toHaveBeenCalled();
    expect(
      fetchMock.mock.calls.some(([url]) => String(url).endsWith("/capture"))
    ).toBe(false);
    expect(recordPaymentEvent).toHaveBeenCalledWith(
      expect.objectContaining({ eventId: "WH-APPROVED-MISSING" })
    );
  });
});
