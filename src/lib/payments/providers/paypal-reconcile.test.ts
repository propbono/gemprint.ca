import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  captureAndVerifyPaypalOrder,
  reconcilePaypalOrder,
} from "./paypal-reconcile";

const mocks = vi.hoisted(() => ({
  markOrderPaid: vi.fn(),
  recordPaymentEvent: vi.fn(),
  fetch: vi.fn(),
}));

vi.mock("../mark-order-paid", () => ({
  markOrderPaid: mocks.markOrderPaid,
}));
vi.mock("../payment-events", () => ({
  recordPaymentEvent: mocks.recordPaymentEvent,
}));

const ACCESS_TOKEN = "A21_test_access_token";

const ORDER = {
  id: 3,
  orderNumber: "GEM-1531",
  totals: { total: 57.63 },
};

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

function completedOrder(overrides: Record<string, unknown> = {}) {
  return {
    id: "PAYPAL-ORDER-1",
    status: "COMPLETED",
    purchase_units: [
      {
        custom_id: "3",
        invoice_id: "GEM-1531",
        payments: {
          captures: [
            {
              id: "CAP-1",
              status: "COMPLETED",
              amount: { currency_code: "CAD", value: "57.63" },
            },
          ],
        },
      },
    ],
    ...overrides,
  };
}

function approvedOrder(overrides: Record<string, unknown> = {}) {
  return {
    id: "PAYPAL-ORDER-1",
    status: "APPROVED",
    purchase_units: [
      {
        custom_id: "3",
        invoice_id: "GEM-1531",
        amount: { currency_code: "CAD", value: "57.63" },
        payments: { captures: [] },
      },
    ],
    ...overrides,
  };
}

type RouteHandler = (
  url: string,
  init?: RequestInit
) => Response | Promise<Response>;

function routeFetch(handler: RouteHandler): void {
  mocks.fetch.mockImplementation(
    async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/v1/oauth2/token")) {
        return jsonResponse({ access_token: ACCESS_TOKEN });
      }
      return handler(url, init);
    }
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", mocks.fetch);
  vi.stubEnv("PAYPAL_CLIENT_ID", "paypal_client_id");
  vi.stubEnv("PAYPAL_CLIENT_SECRET", "paypal_client_secret");
  vi.stubEnv("PAYPAL_ENVIRONMENT", "sandbox");
  mocks.markOrderPaid.mockResolvedValue({
    ok: true,
    order: { id: 3 },
    alreadyPaid: false,
  });
  mocks.recordPaymentEvent.mockResolvedValue({ isNew: true, id: 1 });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("reconcilePaypalOrder", () => {
  it("captures an approved order, verifies the capture, and marks the order paid", async () => {
    const calls: string[] = [];
    routeFetch((url, init) => {
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (url.endsWith("/v2/checkout/orders/PAYPAL-ORDER-1")) {
        return jsonResponse(approvedOrder());
      }
      if (url.endsWith("/v2/checkout/orders/PAYPAL-ORDER-1/capture")) {
        return jsonResponse(completedOrder(), 201);
      }
      throw new Error(`unexpected ${url}`);
    });

    const result = await reconcilePaypalOrder(ORDER, "PAYPAL-ORDER-1");

    expect(result).toBe("paid");
    expect(calls).toEqual([
      "GET https://api-m.sandbox.paypal.com/v2/checkout/orders/PAYPAL-ORDER-1",
      "POST https://api-m.sandbox.paypal.com/v2/checkout/orders/PAYPAL-ORDER-1/capture",
    ]);
    const captureCall = mocks.fetch.mock.calls.find(([url]) =>
      String(url).endsWith("/capture")
    );
    expect(captureCall?.[1]?.headers["PayPal-Request-Id"]).toBe("capture-3");
    expect(captureCall?.[1]?.headers.Authorization).toBe(
      `Bearer ${ACCESS_TOKEN}`
    );
    expect(mocks.markOrderPaid).toHaveBeenCalledWith(3, {
      provider: "paypal",
      reference: "CAP-1",
      gross: 57.63,
      currency: "cad",
    });
  });

  it("does not capture when the order is already COMPLETED", async () => {
    routeFetch((url) => {
      if (url.endsWith("/v2/checkout/orders/PAYPAL-ORDER-1")) {
        return jsonResponse(completedOrder());
      }
      throw new Error(`unexpected ${url}`);
    });

    const result = await reconcilePaypalOrder(ORDER, "PAYPAL-ORDER-1");

    expect(result).toBe("paid");
    expect(
      mocks.fetch.mock.calls.some(([url]) => String(url).endsWith("/capture"))
    ).toBe(false);
    expect(mocks.markOrderPaid).toHaveBeenCalledWith(3, {
      provider: "paypal",
      reference: "CAP-1",
      gross: 57.63,
      currency: "cad",
    });
  });

  it("re-reads the order when capture answers 422 ORDER_ALREADY_CAPTURED", async () => {
    let gets = 0;
    routeFetch((url, init) => {
      if (
        url.endsWith("/v2/checkout/orders/PAYPAL-ORDER-1") &&
        (init?.method ?? "GET") === "GET"
      ) {
        gets += 1;
        return jsonResponse(gets === 1 ? approvedOrder() : completedOrder());
      }
      if (url.endsWith("/capture")) {
        return jsonResponse(
          {
            name: "UNPROCESSABLE_ENTITY",
            details: [{ issue: "ORDER_ALREADY_CAPTURED" }],
          },
          422
        );
      }
      throw new Error(`unexpected ${url}`);
    });

    const result = await reconcilePaypalOrder(ORDER, "PAYPAL-ORDER-1");

    expect(result).toBe("paid");
    expect(gets).toBe(2);
    expect(mocks.markOrderPaid).toHaveBeenCalledWith(
      3,
      expect.objectContaining({ reference: "CAP-1", gross: 57.63 })
    );
  });

  it("does not re-read the order when capture answers 422 with a different issue", async () => {
    let gets = 0;
    routeFetch((url, init) => {
      if (
        url.endsWith("/v2/checkout/orders/PAYPAL-ORDER-1") &&
        (init?.method ?? "GET") === "GET"
      ) {
        gets += 1;
        return jsonResponse(approvedOrder());
      }
      if (url.endsWith("/capture")) {
        return jsonResponse(
          {
            name: "UNPROCESSABLE_ENTITY",
            details: [{ issue: "TRANSACTION_REFUSED" }],
          },
          422
        );
      }
      throw new Error(`unexpected ${url}`);
    });

    const result = await reconcilePaypalOrder(ORDER, "PAYPAL-ORDER-1");

    expect(result).toBe("pending");
    expect(gets).toBe(1);
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
    expect(mocks.recordPaymentEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: "paypal",
        eventId: "paypal-return-capture-declined:3:PAYPAL-ORDER-1",
        type: "failed",
        orderId: 3,
        reference: "PAYPAL-ORDER-1",
        gross: 57.63,
        currency: "cad",
        outcome: "failed",
        status: "recorded",
      })
    );
  });

  it("records a permanent capture decline as a failed payment event without marking paid", async () => {
    routeFetch((url, init) => {
      if ((init?.method ?? "GET") === "GET") {
        return jsonResponse(approvedOrder());
      }
      return jsonResponse(
        {
          name: "UNPROCESSABLE_ENTITY",
          details: [{ issue: "TRANSACTION_REFUSED" }],
        },
        422
      );
    });

    const result = await reconcilePaypalOrder(ORDER, " PAYPAL-ORDER-1 ");

    expect(result).toBe("pending");
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
    expect(mocks.recordPaymentEvent).toHaveBeenCalledWith({
      provider: "paypal",
      eventId: "paypal-return-capture-declined:3:PAYPAL-ORDER-1",
      type: "failed",
      orderId: 3,
      reference: "PAYPAL-ORDER-1",
      gross: 57.63,
      currency: "cad",
      outcome: "failed",
      status: "recorded",
    });
  });

  it("stays pending when recording a permanent decline fails", async () => {
    routeFetch((url, init) => {
      if ((init?.method ?? "GET") === "GET") {
        return jsonResponse(approvedOrder());
      }
      return jsonResponse(
        {
          name: "UNPROCESSABLE_ENTITY",
          details: [{ issue: "TRANSACTION_REFUSED" }],
        },
        422
      );
    });
    mocks.recordPaymentEvent.mockRejectedValue(new Error("db down"));

    const result = await reconcilePaypalOrder(ORDER, "PAYPAL-ORDER-1");

    expect(result).toBe("pending");
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
  });

  it("does not record a payment event for a pre-capture mismatch", async () => {
    routeFetch((url) => {
      if (url.endsWith("/v2/checkout/orders/PAYPAL-ORDER-1")) {
        return jsonResponse(
          approvedOrder({
            purchase_units: [
              {
                custom_id: "3",
                invoice_id: "GEM-1531",
                amount: { currency_code: "CAD", value: "65.12" },
                payments: { captures: [] },
              },
            ],
          })
        );
      }
      throw new Error(`unexpected ${url}`);
    });

    const result = await reconcilePaypalOrder(ORDER, "PAYPAL-ORDER-1");

    expect(result).toBe("pending");
    expect(mocks.recordPaymentEvent).not.toHaveBeenCalled();
  });

  it("does not capture when the approved order amount mismatches the order total", async () => {
    routeFetch((url) => {
      if (url.endsWith("/v2/checkout/orders/PAYPAL-ORDER-1")) {
        return jsonResponse(
          approvedOrder({
            purchase_units: [
              {
                custom_id: "3",
                invoice_id: "GEM-1531",
                amount: { currency_code: "CAD", value: "65.12" },
                payments: { captures: [] },
              },
            ],
          })
        );
      }
      throw new Error(`unexpected ${url}`);
    });

    const result = await reconcilePaypalOrder(ORDER, "PAYPAL-ORDER-1");

    expect(result).toBe("pending");
    expect(
      mocks.fetch.mock.calls.some(([url]) => String(url).endsWith("/capture"))
    ).toBe(false);
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
  });

  it("does not capture when the approved order currency is not CAD", async () => {
    routeFetch((url) => {
      if (url.endsWith("/v2/checkout/orders/PAYPAL-ORDER-1")) {
        return jsonResponse(
          approvedOrder({
            purchase_units: [
              {
                custom_id: "3",
                invoice_id: "GEM-1531",
                amount: { currency_code: "USD", value: "57.63" },
                payments: { captures: [] },
              },
            ],
          })
        );
      }
      throw new Error(`unexpected ${url}`);
    });

    const result = await reconcilePaypalOrder(ORDER, "PAYPAL-ORDER-1");

    expect(result).toBe("pending");
    expect(
      mocks.fetch.mock.calls.some(([url]) => String(url).endsWith("/capture"))
    ).toBe(false);
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
  });

  it("does not capture when the approved order identity belongs to another order", async () => {
    routeFetch((url) => {
      if (url.endsWith("/v2/checkout/orders/PAYPAL-ORDER-1")) {
        return jsonResponse(
          approvedOrder({
            purchase_units: [
              {
                custom_id: "99",
                invoice_id: "GEM-9999",
                amount: { currency_code: "CAD", value: "57.63" },
                payments: { captures: [] },
              },
            ],
          })
        );
      }
      throw new Error(`unexpected ${url}`);
    });

    const result = await reconcilePaypalOrder(ORDER, "PAYPAL-ORDER-1");

    expect(result).toBe("pending");
    expect(
      mocks.fetch.mock.calls.some(([url]) => String(url).endsWith("/capture"))
    ).toBe(false);
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
  });

  it("does not capture an order that is not APPROVED", async () => {
    routeFetch((url) => {
      if (url.endsWith("/v2/checkout/orders/PAYPAL-ORDER-1")) {
        return jsonResponse(approvedOrder({ status: "CREATED" }));
      }
      throw new Error(`unexpected ${url}`);
    });

    const result = await reconcilePaypalOrder(ORDER, "PAYPAL-ORDER-1");

    expect(result).toBe("pending");
    expect(
      mocks.fetch.mock.calls.some(([url]) => String(url).endsWith("/capture"))
    ).toBe(false);
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
  });

  it("stays pending when the capture amount does not match the order total", async () => {
    routeFetch((url, init) => {
      if ((init?.method ?? "GET") === "GET") {
        return jsonResponse(approvedOrder());
      }
      return jsonResponse(
        completedOrder({
          purchase_units: [
            {
              custom_id: "3",
              invoice_id: "GEM-1531",
              payments: {
                captures: [
                  {
                    id: "CAP-1",
                    status: "COMPLETED",
                    amount: { currency_code: "CAD", value: "65.12" },
                  },
                ],
              },
            },
          ],
        }),
        201
      );
    });

    const result = await reconcilePaypalOrder(ORDER, "PAYPAL-ORDER-1");

    expect(result).toBe("pending");
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
  });

  it("stays pending when the capture currency is not CAD", async () => {
    routeFetch((url, init) => {
      if ((init?.method ?? "GET") === "GET") {
        return jsonResponse(approvedOrder());
      }
      return jsonResponse(
        completedOrder({
          purchase_units: [
            {
              custom_id: "3",
              invoice_id: "GEM-1531",
              payments: {
                captures: [
                  {
                    id: "CAP-1",
                    status: "COMPLETED",
                    amount: { currency_code: "USD", value: "57.63" },
                  },
                ],
              },
            },
          ],
        }),
        201
      );
    });

    const result = await reconcilePaypalOrder(ORDER, "PAYPAL-ORDER-1");

    expect(result).toBe("pending");
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
  });

  it("stays pending when custom_id and invoice_id belong to another order", async () => {
    routeFetch(() =>
      jsonResponse(
        completedOrder({
          purchase_units: [
            {
              custom_id: "99",
              invoice_id: "GEM-9999",
              payments: {
                captures: [
                  {
                    id: "CAP-1",
                    status: "COMPLETED",
                    amount: { currency_code: "CAD", value: "57.63" },
                  },
                ],
              },
            },
          ],
        })
      )
    );

    const result = await reconcilePaypalOrder(ORDER, "PAYPAL-ORDER-1");

    expect(result).toBe("pending");
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
  });

  it("stays pending when the order never reaches COMPLETED", async () => {
    routeFetch((url, init) => {
      if ((init?.method ?? "GET") === "GET") {
        return jsonResponse(approvedOrder());
      }
      return jsonResponse(
        {
          name: "UNPROCESSABLE_ENTITY",
          details: [{ issue: "ORDER_NOT_APPROVED" }],
        },
        422
      );
    });

    const result = await reconcilePaypalOrder(ORDER, "PAYPAL-ORDER-1");

    expect(result).toBe("pending");
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
  });

  it("stays pending when the capture fails (network error)", async () => {
    routeFetch((_url, init) => {
      if ((init?.method ?? "GET") === "GET") {
        return jsonResponse(approvedOrder());
      }
      throw new Error("network down");
    });

    const result = await reconcilePaypalOrder(ORDER, "PAYPAL-ORDER-1");

    expect(result).toBe("pending");
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
  });

  it("stays pending and calls nothing when credentials are missing", async () => {
    vi.stubEnv("PAYPAL_CLIENT_ID", "");

    const result = await reconcilePaypalOrder(ORDER, "PAYPAL-ORDER-1");

    expect(result).toBe("pending");
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
  });

  it("stays pending when the order total is missing", async () => {
    const result = await reconcilePaypalOrder(
      { id: 3, orderNumber: "GEM-1531", totals: { total: null } },
      "PAYPAL-ORDER-1"
    );

    expect(result).toBe("pending");
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("stays pending when markOrderPaid rejects the reconciliation", async () => {
    routeFetch(() => jsonResponse(completedOrder()));
    mocks.markOrderPaid.mockResolvedValue({
      ok: false,
      error: "payment amount does not match order total",
    });

    const result = await reconcilePaypalOrder(ORDER, "PAYPAL-ORDER-1");

    expect(result).toBe("pending");
  });

  it("stays pending when the initial GET fails", async () => {
    routeFetch(() => jsonResponse({ name: "RESOURCE_NOT_FOUND" }, 404));

    const result = await reconcilePaypalOrder(ORDER, "PAYPAL-ORDER-1");

    expect(result).toBe("pending");
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
  });

  it("shares one overall deadline across all PayPal calls", async () => {
    routeFetch((url, init) => {
      if ((init?.method ?? "GET") === "GET") {
        return jsonResponse(approvedOrder());
      }
      return jsonResponse(completedOrder(), 201);
    });
    // The first remaining() check leaves budget for the token exchange; by the
    // next one the overall deadline has already elapsed, so the order GET is
    // never attempted even though PayPal would have answered.
    let calls = 0;
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => {
      calls += 1;
      return calls <= 2 ? 1000 : 5000;
    });

    const result = await reconcilePaypalOrder(ORDER, "PAYPAL-ORDER-1", 200);
    nowSpy.mockRestore();

    expect(result).toBe("pending");
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
  });

  it("returns pending without any call when no time budget is left", async () => {
    const result = await reconcilePaypalOrder(ORDER, "PAYPAL-ORDER-1", 0);

    expect(result).toBe("pending");
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
  });
});

describe("captureAndVerifyPaypalOrder failure classification", () => {
  it("classifies a permanent 4xx capture decline as permanent", async () => {
    routeFetch((url, init) => {
      if ((init?.method ?? "GET") === "GET") {
        return jsonResponse(approvedOrder());
      }
      return jsonResponse(
        {
          name: "UNPROCESSABLE_ENTITY",
          details: [{ issue: "TRANSACTION_REFUSED" }],
        },
        422
      );
    });

    const result = await captureAndVerifyPaypalOrder(ORDER, "PAYPAL-ORDER-1");

    expect(result).toEqual({
      ok: false,
      reason: "permanent",
      cause: "declined",
    });
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
  });

  it("classifies a 429 capture failure as transient", async () => {
    routeFetch((url, init) => {
      if ((init?.method ?? "GET") === "GET") {
        return jsonResponse(approvedOrder());
      }
      return jsonResponse({ name: "RATE_LIMIT_REACHED" }, 429);
    });

    const result = await captureAndVerifyPaypalOrder(ORDER, "PAYPAL-ORDER-1");

    expect(result).toEqual({ ok: false, reason: "transient" });
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
  });

  it("classifies a 408 capture failure as transient", async () => {
    routeFetch((url, init) => {
      if ((init?.method ?? "GET") === "GET") {
        return jsonResponse(approvedOrder());
      }
      return jsonResponse({ name: "REQUEST_TIMEOUT" }, 408);
    });

    const result = await captureAndVerifyPaypalOrder(ORDER, "PAYPAL-ORDER-1");

    expect(result).toEqual({ ok: false, reason: "transient" });
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
  });
});
