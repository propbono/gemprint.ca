import { markOrderPaid } from "@/lib/payments/mark-order-paid";
import { recordPaymentEvent } from "@/lib/payments/payment-events";
import type { Order } from "@/payload-types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

vi.mock("@/lib/payments/mark-order-paid", () => ({
  markOrderPaid: vi.fn(),
}));
vi.mock("@/lib/payments/payment-events", () => ({
  recordPaymentEvent: vi.fn(),
}));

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
  vi.mocked(markOrderPaid).mockResolvedValue({
    ok: true,
    order: {} as Order,
    alreadyPaid: false,
  });
  vi.mocked(recordPaymentEvent).mockResolvedValue({ isNew: true });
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

  it("returns 500 and does not record when the capture amount mismatches", async () => {
    vi.mocked(markOrderPaid).mockResolvedValue({
      ok: false,
      error: "payment amount does not match order total",
    });

    const response = await post();

    expect(response.status).toBe(500);
    expect(recordPaymentEvent).not.toHaveBeenCalled();
  });

  it("returns 500 and does not record when the capture currency is not CAD", async () => {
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
    expect(recordPaymentEvent).not.toHaveBeenCalled();
  });

  it("answers 200 and marks nothing for a replayed event", async () => {
    vi.mocked(markOrderPaid).mockResolvedValue({
      ok: true,
      order: {} as Order,
      alreadyPaid: true,
    });
    vi.mocked(recordPaymentEvent).mockResolvedValue({ isNew: false });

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
