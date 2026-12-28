import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getEnabledPaymentProviders,
  getPaymentMethodOptions,
  getPaymentProvider,
} from "../registry";
import type { NormalizedPaymentEvent, PaymentOrder } from "../types";
import {
  PAYPAL_API_TIMEOUT_MS,
  approveUrlFromLinks,
  formatPaypalAmount,
  normalizePaypalEvent,
  paypalApiBase,
  paypalEnabled,
  paypalEnvironment,
  paypalProvider,
  resolveApprovedPaypalWebhook,
} from "./paypal";
import { PAYPAL_PROVIDER_ID } from "./paypal-client";
import {
  type FakeOrderRow,
  type FakeOrdersPool,
  createFailingPool,
  createFakeOrdersPool,
} from "./pending-write.testkit";

const mocks = vi.hoisted(() => ({
  getPayload: vi.fn(),
  fetch: vi.fn(),
}));

vi.mock("payload", async (importOriginal) => {
  const actual = await importOriginal<typeof import("payload")>();
  return { ...actual, getPayload: mocks.getPayload };
});

const ACCESS_TOKEN = "A21_test_access_token";
const CLIENT_ID = "paypal_client_id_test";
const CLIENT_SECRET = "paypal_client_secret_test";

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

function makeOrder(overrides: Partial<PaymentOrder> = {}): PaymentOrder {
  return {
    id: 42,
    orderNumber: "GEM-1530",
    items: [
      {
        name: "Business Cards · 3.5 x 1.75",
        description: "250 × 1 Side, Gloss AQ",
        quantity: 250,
        lineTotal: 150.86,
      },
    ],
    totals: { subtotal: 133.5, tax: 17.36, shipping: 0, total: 150.86 },
    ...overrides,
  };
}

function stubCredentials(): void {
  vi.stubEnv("PAYPAL_CLIENT_ID", CLIENT_ID);
  vi.stubEnv("PAYPAL_CLIENT_SECRET", CLIENT_SECRET);
  vi.stubEnv("PAYPAL_WEBHOOK_ID", "WH-WEBHOOK-ID-1");
  vi.stubEnv("PAYPAL_ENVIRONMENT", "sandbox");
  vi.stubEnv("PAYPAL_PAYMENTS_ENABLED", "");
  vi.stubEnv("PAYMENTS_ENABLED", "");
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_123");
  vi.stubEnv("STRIPE_PAYMENTS_ENABLED", "");
  vi.stubEnv("INTERAC_ETRANSFER_ENABLED", "");
}

function startFetchMock(
  overrides: {
    tokenStatus?: number;
    orderStatus?: number;
    orderBody?: unknown;
  } = {}
): void {
  mocks.fetch.mockImplementation(
    async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/v1/oauth2/token")) {
        if (overrides.tokenStatus && overrides.tokenStatus !== 200) {
          return jsonResponse(
            { error: "invalid_client" },
            overrides.tokenStatus
          );
        }
        return jsonResponse({ access_token: ACCESS_TOKEN });
      }
      if (url.endsWith("/v2/checkout/orders") && init?.method === "POST") {
        const status = overrides.orderStatus ?? 200;
        return jsonResponse(
          overrides.orderBody ?? {
            id: "PAYPAL-ORDER-1",
            status: "CREATED",
            links: [
              {
                rel: "self",
                href: "https://api-m.sandbox.paypal.com/v2/checkout/orders/PAYPAL-ORDER-1",
              },
              {
                rel: "approve",
                href: "https://www.sandbox.paypal.com/checkoutnow?token=PAYPAL-ORDER-1",
              },
            ],
          },
          status
        );
      }
      throw new Error(`unexpected fetch: ${url}`);
    }
  );
}

let fakeOrders: FakeOrdersPool;

/** Seed the fake `orders` table and hand it to the Payload mock. */
function seedOrders(
  row: Partial<FakeOrderRow> & { id: number; paymentStatus: string }
): FakeOrdersPool {
  const fake = createFakeOrdersPool([row]);
  mocks.getPayload.mockResolvedValue({ db: { pool: fake.pool } });
  return fake;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", mocks.fetch);
  stubCredentials();
  fakeOrders = seedOrders({ id: 42, paymentStatus: "unpaid" });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("paypalEnabled", () => {
  const credentials = {
    PAYPAL_CLIENT_ID: "id",
    PAYPAL_CLIENT_SECRET: "secret",
  };
  const webhookId = { PAYPAL_WEBHOOK_ID: "WH-WEBHOOK-ID-1" };

  it("is false when either credential is missing", () => {
    expect(paypalEnabled({})).toBe(false);
    expect(paypalEnabled({ ...webhookId, PAYPAL_CLIENT_ID: "id" })).toBe(false);
    expect(
      paypalEnabled({ ...webhookId, PAYPAL_CLIENT_SECRET: "secret" })
    ).toBe(false);
    expect(
      paypalEnabled({
        ...webhookId,
        PAYPAL_CLIENT_ID: "  ",
        PAYPAL_CLIENT_SECRET: "s",
      })
    ).toBe(false);
  });

  it("is false when PAYPAL_WEBHOOK_ID is missing or blank", () => {
    expect(paypalEnabled(credentials)).toBe(false);
    expect(paypalEnabled({ ...credentials, PAYPAL_WEBHOOK_ID: "" })).toBe(
      false
    );
    expect(paypalEnabled({ ...credentials, PAYPAL_WEBHOOK_ID: "  " })).toBe(
      false
    );
  });

  it("is true with both credentials, a webhook id and no explicit opt-out", () => {
    const env = { ...credentials, ...webhookId };
    expect(paypalEnabled(env)).toBe(true);
    expect(paypalEnabled({ ...env, PAYPAL_PAYMENTS_ENABLED: "" })).toBe(true);
    expect(paypalEnabled({ ...env, PAYPAL_PAYMENTS_ENABLED: "true" })).toBe(
      true
    );
    expect(paypalEnabled({ ...env, PAYPAL_PAYMENTS_ENABLED: "1" })).toBe(true);
  });

  it("fails closed on any other explicit per-rail flag value", () => {
    for (const value of ["false", "0", "off", "no", "disabled", "typo"]) {
      expect(
        paypalEnabled({
          ...credentials,
          ...webhookId,
          PAYPAL_PAYMENTS_ENABLED: value,
        })
      ).toBe(false);
    }
  });

  it("global PAYMENTS_ENABLED wins over the PayPal rail flag and credentials", () => {
    expect(
      paypalEnabled({
        ...credentials,
        ...webhookId,
        PAYPAL_PAYMENTS_ENABLED: "true",
        PAYMENTS_ENABLED: "false",
      })
    ).toBe(false);
    expect(
      paypalEnabled({
        ...credentials,
        ...webhookId,
        PAYMENTS_ENABLED: "0",
      })
    ).toBe(false);
  });
});

describe("paypalEnvironment / paypalApiBase", () => {
  it("defaults to the sandbox API base", () => {
    expect(paypalEnvironment({})).toBe("sandbox");
    expect(paypalApiBase({})).toBe("https://api-m.sandbox.paypal.com");
    expect(paypalApiBase({ PAYPAL_ENVIRONMENT: "sandbox" })).toBe(
      "https://api-m.sandbox.paypal.com"
    );
    expect(paypalApiBase({ PAYPAL_ENVIRONMENT: "bogus" })).toBe(
      "https://api-m.sandbox.paypal.com"
    );
  });

  it("switches to the live API base only for PAYPAL_ENVIRONMENT=live", () => {
    expect(paypalEnvironment({ PAYPAL_ENVIRONMENT: " LIVE " })).toBe("live");
    expect(paypalApiBase({ PAYPAL_ENVIRONMENT: "live" })).toBe(
      "https://api-m.paypal.com"
    );
  });
});

describe("formatPaypalAmount", () => {
  it("formats the server total as a 2dp decimal string", () => {
    expect(formatPaypalAmount(150.86)).toBe("150.86");
    expect(formatPaypalAmount(133)).toBe("133.00");
    expect(formatPaypalAmount(0.1 + 0.2)).toBe("0.30");
  });
});

describe("paypalProvider registry wiring", () => {
  it("registers the PayPal automatic provider with its label", () => {
    const provider = getPaymentProvider(PAYPAL_PROVIDER_ID);
    expect(provider).toBe(paypalProvider);
    expect(provider?.id).toBe("paypal");
    expect(provider?.label).toBe("PayPal");
    expect(provider?.mode).toBe("automatic");
    expect(provider?.description).toMatch(/paypal/i);
  });

  it("is hidden when PayPal credentials are absent", () => {
    vi.stubEnv("PAYPAL_CLIENT_ID", "");
    vi.stubEnv("PAYPAL_CLIENT_SECRET", "");
    expect(getEnabledPaymentProviders().some((p) => p.id === "paypal")).toBe(
      false
    );
    expect(
      getPaymentMethodOptions().some((option) => option.id === "paypal")
    ).toBe(false);
  });

  it("appears in checkout payment options when credentials are configured", () => {
    const options = getPaymentMethodOptions();
    expect(options.map((option) => option.id)).toEqual([
      "stripe",
      "paypal",
      "interac",
    ]);
    const paypalOption = options.find((option) => option.id === "paypal");
    expect(paypalOption).toEqual({
      id: "paypal",
      label: "PayPal",
      description: expect.any(String),
      mode: "automatic",
    });
  });

  it("hides PayPal when PAYPAL_PAYMENTS_ENABLED is false even with credentials", () => {
    vi.stubEnv("PAYPAL_PAYMENTS_ENABLED", "false");
    expect(getEnabledPaymentProviders().some((p) => p.id === "paypal")).toBe(
      false
    );
  });
});

describe("paypalProvider.start", () => {
  it("creates a CAPTURE order for the server total and redirects to the approve link", async () => {
    startFetchMock();

    const result = await paypalProvider.start(makeOrder(), {
      requestOrigin: "https://gemprint.ca",
    });

    expect(result).toEqual({
      kind: "redirect",
      url: "https://www.sandbox.paypal.com/checkoutnow?token=PAYPAL-ORDER-1",
      reference: "PAYPAL-ORDER-1",
    });

    // Token exchange: Basic auth with the app credentials, client_credentials grant.
    const [tokenUrl, tokenInit] = mocks.fetch.mock.calls[0];
    expect(tokenUrl).toBe("https://api-m.sandbox.paypal.com/v1/oauth2/token");
    expect(tokenInit.method).toBe("POST");
    expect(tokenInit.body).toBe("grant_type=client_credentials");
    expect(tokenInit.headers.Authorization).toBe(
      `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString("base64")}`
    );

    // Order creation: bearer token, idempotency key, server-authoritative amount.
    const [orderUrl, orderInit] = mocks.fetch.mock.calls[1];
    expect(orderUrl).toBe(
      "https://api-m.sandbox.paypal.com/v2/checkout/orders"
    );
    expect(orderInit.headers.Authorization).toBe(`Bearer ${ACCESS_TOKEN}`);
    expect(orderInit.headers["PayPal-Request-Id"]).toMatch(
      /^order-42-[a-f0-9]{64}$/
    );
    const body = JSON.parse(orderInit.body as string);
    expect(body.intent).toBe("CAPTURE");
    expect(body.purchase_units[0]).toMatchObject({
      amount: { currency_code: "CAD", value: "150.86" },
      custom_id: "42",
      invoice_id: "GEM-1530",
    });
    expect(body.payment_source.paypal.experience_context).toMatchObject({
      return_url: "https://gemprint.ca/checkout/confirmation?order=GEM-1530",
      cancel_url:
        "https://gemprint.ca/checkout/confirmation?order=GEM-1530&cancelled=1",
      user_action: "PAY_NOW",
      shipping_preference: "NO_SHIPPING",
      brand_name: "Gemprint",
    });

    // Pending rail persisted with the PayPal order id as the reference, via a
    // single conditional UPDATE guarded on the order still being unpaid/pending.
    expect(fakeOrders.rows.get(42)).toEqual({
      id: 42,
      paymentStatus: "pending",
      paymentProvider: "paypal",
      paymentReference: "PAYPAL-ORDER-1",
    });
    expect(fakeOrders.queries).toHaveLength(1);
    expect(fakeOrders.queries[0].text).toContain(`UPDATE "orders"`);
    expect(fakeOrders.queries[0].text).toMatch(
      /"payment_status"\s+IN\s*\(\s*'unpaid'\s*,\s*'pending'\s*\)/
    );
    expect(fakeOrders.queries[0].values).toEqual([
      42,
      "paypal",
      "PAYPAL-ORDER-1",
    ]);
  });

  it.each(["paid", "refunded", "failed"])(
    "returns the generic error and does not regress an order that is already %s",
    async (paymentStatus) => {
      startFetchMock();
      fakeOrders = seedOrders({
        id: 42,
        paymentStatus,
        paymentProvider: "paypal",
        paymentReference: "CAPTURE-existing-paid",
      });

      const result = await paypalProvider.start(makeOrder(), {});

      expect(result).toEqual({
        kind: "error",
        message: "We could not start your PayPal payment — please try again.",
      });
      // No pending downgrade was written and the paid reference survived.
      expect(fakeOrders.rows.get(42)).toEqual({
        id: 42,
        paymentStatus,
        paymentProvider: "paypal",
        paymentReference: "CAPTURE-existing-paid",
      });
    }
  );

  it("returns the generic error when the pending write fails and creates nothing", async () => {
    startFetchMock();
    mocks.getPayload.mockResolvedValue({
      db: { pool: createFailingPool().pool },
    });

    const result = await paypalProvider.start(makeOrder(), {});

    expect(result).toEqual({
      kind: "error",
      message: "We could not start your PayPal payment — please try again.",
    });
    expect(JSON.stringify(result)).not.toContain(ACCESS_TOKEN);
  });

  it("uses the payer-action link when no approve link is present", async () => {
    mocks.fetch.mockImplementation(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith("/v1/oauth2/token")) {
        return jsonResponse({ access_token: ACCESS_TOKEN });
      }
      return jsonResponse({
        id: "PAYPAL-ORDER-2",
        links: [
          {
            rel: "payer-action",
            href: "https://www.sandbox.paypal.com/payer-action?token=PAYPAL-ORDER-2",
          },
        ],
      });
    });

    const result = await paypalProvider.start(makeOrder(), {});
    expect(result).toEqual({
      kind: "redirect",
      url: "https://www.sandbox.paypal.com/payer-action?token=PAYPAL-ORDER-2",
      reference: "PAYPAL-ORDER-2",
    });
  });

  it("targets the live API base when PAYPAL_ENVIRONMENT=live", async () => {
    vi.stubEnv("PAYPAL_ENVIRONMENT", "live");
    startFetchMock();

    await paypalProvider.start(makeOrder(), {});

    expect(mocks.fetch.mock.calls[0][0]).toBe(
      "https://api-m.paypal.com/v1/oauth2/token"
    );
    expect(mocks.fetch.mock.calls[1][0]).toBe(
      "https://api-m.paypal.com/v2/checkout/orders"
    );
  });

  it("returns the generic error and never leaks the token when order creation fails", async () => {
    startFetchMock({ orderStatus: 500, orderBody: { name: "INTERNAL" } });

    const result = await paypalProvider.start(makeOrder(), {});

    expect(result).toEqual({
      kind: "error",
      message: "We could not start your PayPal payment — please try again.",
    });
    expect(JSON.stringify(result)).not.toContain(ACCESS_TOKEN);
    expect(JSON.stringify(result)).not.toContain(CLIENT_SECRET);
  });

  it("returns the generic error when the token exchange fails", async () => {
    startFetchMock({ tokenStatus: 401 });

    const result = await paypalProvider.start(makeOrder(), {});
    expect(result).toEqual({
      kind: "error",
      message: "We could not start your PayPal payment — please try again.",
    });
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });

  it("returns the generic error when the response has no approve link", async () => {
    startFetchMock({
      orderBody: { id: "PAYPAL-ORDER-3", links: [{ rel: "self", href: "x" }] },
    });

    const result = await paypalProvider.start(makeOrder(), {});
    expect(result).toEqual({
      kind: "error",
      message: "We could not start your PayPal payment — please try again.",
    });
  });

  it("returns the generic error when the order has no usable total", async () => {
    const result = await paypalProvider.start(
      makeOrder({
        totals: { subtotal: 10, tax: 1.3, shipping: 0, total: null },
      }),
      {}
    );
    expect(result).toEqual({
      kind: "error",
      message: "We could not start your PayPal payment — please try again.",
    });
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("returns the generic error when persisting the pending reference fails", async () => {
    startFetchMock();
    mocks.getPayload.mockResolvedValue({
      update: vi.fn(async () => {
        throw new Error("db down");
      }),
    });

    const result = await paypalProvider.start(makeOrder(), {});
    expect(result).toEqual({
      kind: "error",
      message: "We could not start your PayPal payment — please try again.",
    });
    // The write failed before any row was touched: nothing became pending.
    expect(fakeOrders.rows.get(42)?.paymentStatus).toBe("unpaid");
  });

  it("returns the generic error on a network failure", async () => {
    mocks.fetch.mockRejectedValue(new Error("network down"));

    const result = await paypalProvider.start(makeOrder(), {});
    expect(result).toEqual({
      kind: "error",
      message: "We could not start your PayPal payment — please try again.",
    });
  });

  it("bounds PayPal calls with the shared timeout signal", async () => {
    startFetchMock();

    await paypalProvider.start(makeOrder(), {});

    const [, orderInit] = mocks.fetch.mock.calls[1];
    expect(orderInit.signal).toBeInstanceOf(AbortSignal);
    expect(PAYPAL_API_TIMEOUT_MS).toBeGreaterThanOrEqual(8000);
    expect(PAYPAL_API_TIMEOUT_MS).toBeLessThanOrEqual(10000);
  });

  it("mints a fresh PayPal order when the discount changed the total after a pending order was created", async () => {
    const created: Array<{ requestId: string; value: string }> = [];
    mocks.fetch.mockImplementation(
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("/v1/oauth2/token")) {
          return jsonResponse({ access_token: ACCESS_TOKEN });
        }
        const headers = (init?.headers ?? {}) as Record<string, string>;
        if (url.endsWith("/v2/checkout/orders") && init?.method === "POST") {
          const body = JSON.parse(String(init.body));
          const value = body.purchase_units[0].amount.value as string;
          created.push({
            requestId: headers["PayPal-Request-Id"],
            value,
          });
          const id =
            created.length === 1 ? "PAYPAL-ORDER-OLD" : "PAYPAL-ORDER-NEW";
          return jsonResponse({
            id,
            status: "CREATED",
            links: [
              {
                rel: "approve",
                href: `https://www.sandbox.paypal.com/checkoutnow?token=${id}`,
              },
            ],
          });
        }
        if (
          url.endsWith("/v2/checkout/orders/PAYPAL-ORDER-OLD") &&
          init?.method === "GET"
        ) {
          return jsonResponse({
            id: "PAYPAL-ORDER-OLD",
            status: "CREATED",
            purchase_units: [
              {
                amount: { currency_code: "CAD", value: "150.86" },
                custom_id: "42",
                invoice_id: "GEM-1530",
              },
            ],
            links: [
              {
                rel: "approve",
                href: "https://www.sandbox.paypal.com/checkoutnow?token=PAYPAL-ORDER-OLD",
              },
            ],
          });
        }
        throw new Error(`unexpected fetch: ${url}`);
      }
    );

    await paypalProvider.start(
      makeOrder({ updatedAt: "2027-01-01T00:00:00Z" }),
      { requestOrigin: "https://gemprint.ca" }
    );
    const result = await paypalProvider.start(
      makeOrder({
        updatedAt: "2027-01-01T00:01:00Z",
        paymentProvider: "paypal",
        paymentReference: "PAYPAL-ORDER-OLD",
        totals: {
          subtotal: 133.5,
          discount: 16.59,
          tax: 15.2,
          shipping: 0,
          total: 132.11,
        },
      }),
      { requestOrigin: "https://gemprint.ca" }
    );

    expect(result).toEqual({
      kind: "redirect",
      url: "https://www.sandbox.paypal.com/checkoutnow?token=PAYPAL-ORDER-NEW",
      reference: "PAYPAL-ORDER-NEW",
    });
    expect(created).toHaveLength(2);
    expect(created[0].value).toBe("150.86");
    expect(created[1].value).toBe("132.11");
    expect(created[0].requestId).toMatch(/^order-42-[a-f0-9]{64}$/);
    expect(created[1].requestId).toMatch(/^order-42-[a-f0-9]{64}$/);
    expect(created[1].requestId).not.toBe(created[0].requestId);
    expect(fakeOrders.rows.get(42)).toMatchObject({
      paymentStatus: "pending",
      paymentProvider: "paypal",
      paymentReference: "PAYPAL-ORDER-NEW",
    });
  });

  it("reuses a recorded pending PayPal order that is still payable and matches the current total", async () => {
    startFetchMock();

    await paypalProvider.start(
      makeOrder({ updatedAt: "2027-01-01T00:00:00Z" }),
      { requestOrigin: "https://gemprint.ca" }
    );
    const postCallsAfterFirst = mocks.fetch.mock.calls.filter(
      ([url, init]) =>
        String(url).endsWith("/v2/checkout/orders") &&
        (init as RequestInit | undefined)?.method === "POST"
    ).length;
    mocks.fetch.mockImplementation(
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("/v1/oauth2/token")) {
          return jsonResponse({ access_token: ACCESS_TOKEN });
        }
        if (
          url.endsWith("/v2/checkout/orders/PAYPAL-ORDER-1") &&
          init?.method === "GET"
        ) {
          return jsonResponse({
            id: "PAYPAL-ORDER-1",
            status: "CREATED",
            purchase_units: [
              {
                amount: { currency_code: "CAD", value: "150.86" },
                custom_id: "42",
                invoice_id: "GEM-1530",
              },
            ],
            links: [
              {
                rel: "approve",
                href: "https://www.sandbox.paypal.com/checkoutnow?token=PAYPAL-ORDER-1",
              },
            ],
          });
        }
        throw new Error(`unexpected fetch: ${url}`);
      }
    );

    const result = await paypalProvider.start(
      makeOrder({
        updatedAt: "2027-01-01T00:01:00Z",
        paymentProvider: "paypal",
        paymentReference: "PAYPAL-ORDER-1",
      }),
      { requestOrigin: "https://gemprint.ca" }
    );

    expect(result).toEqual({
      kind: "redirect",
      url: "https://www.sandbox.paypal.com/checkoutnow?token=PAYPAL-ORDER-1",
      reference: "PAYPAL-ORDER-1",
    });
    expect(postCallsAfterFirst).toBe(1);
  });

  it("never replays an expired PayPal order when the order content reverts A → B → A", async () => {
    const requestIds: string[] = [];
    let createdCount = 0;
    mocks.fetch.mockImplementation(
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("/v1/oauth2/token")) {
          return jsonResponse({ access_token: ACCESS_TOKEN });
        }
        if (url.endsWith("/v2/checkout/orders") && init?.method === "POST") {
          const headers = (init?.headers ?? {}) as Record<string, string>;
          requestIds.push(headers["PayPal-Request-Id"]);
          createdCount += 1;
          const id = `PAYPAL-ORDER-${createdCount}`;
          return jsonResponse({
            id,
            status: "CREATED",
            links: [
              {
                rel: "approve",
                href: `https://www.sandbox.paypal.com/checkoutnow?token=${id}`,
              },
            ],
          });
        }
        if (url.includes("/v2/checkout/orders/") && init?.method === "GET") {
          return jsonResponse(
            { id: "STALE", status: "EXPIRED", links: [] },
            200
          );
        }
        throw new Error(`unexpected fetch: ${url}`);
      }
    );

    const contentA = {
      totals: {
        subtotal: 133.5,
        discount: 16.59,
        tax: 15.2,
        shipping: 0,
        total: 132.11,
      },
    };
    const contentB = {
      totals: { subtotal: 133.5, tax: 17.36, shipping: 0, total: 150.86 },
    };

    await paypalProvider.start(
      makeOrder({ ...contentA, updatedAt: "2027-01-01T00:00:00Z" }),
      { requestOrigin: "https://gemprint.ca" }
    );
    await paypalProvider.start(
      makeOrder({
        ...contentB,
        updatedAt: "2027-01-01T00:01:00Z",
        paymentProvider: "paypal",
        paymentReference: "PAYPAL-ORDER-1",
      }),
      { requestOrigin: "https://gemprint.ca" }
    );
    const result = await paypalProvider.start(
      makeOrder({
        ...contentA,
        updatedAt: "2027-01-01T00:02:00Z",
        paymentProvider: "paypal",
        paymentReference: "PAYPAL-ORDER-2",
      }),
      { requestOrigin: "https://gemprint.ca" }
    );

    expect(result).toEqual({
      kind: "redirect",
      url: "https://www.sandbox.paypal.com/checkoutnow?token=PAYPAL-ORDER-3",
      reference: "PAYPAL-ORDER-3",
    });
    expect(new Set(requestIds).size).toBe(3);
  });

  it("exposes a fallback helper for approve links", () => {
    expect(
      approveUrlFromLinks([
        { rel: "payer-action", href: "https://fallback" },
        { rel: "approve", href: "https://primary" },
      ])
    ).toBe("https://primary");
  });
});

describe("normalizePaypalEvent", () => {
  const captureEvent = (resource: Record<string, unknown> = {}) => ({
    id: "WH-EVT-1",
    event_type: "PAYMENT.CAPTURE.COMPLETED",
    resource: {
      id: "CAP-1",
      custom_id: "42",
      invoice_id: "GEM-1530",
      status: "COMPLETED",
      amount: { currency_code: "CAD", value: "150.86" },
      ...resource,
    },
  });

  it("reduces a PAYMENT.CAPTURE.COMPLETED with our order id to a paid event", () => {
    expect(normalizePaypalEvent(captureEvent())).toEqual({
      provider: "paypal",
      eventId: "WH-EVT-1",
      orderId: "42",
      reference: "CAP-1",
      outcome: "paid",
      gross: 150.86,
      currency: "cad",
      rawType: "PAYMENT.CAPTURE.COMPLETED",
    });
  });

  it("parses a numeric custom_id as the order id", () => {
    const event = normalizePaypalEvent(captureEvent({ custom_id: 42 }));
    expect(event?.orderId).toBe("42");
    expect(event?.outcome).toBe("paid");
  });

  it("ignores a capture with missing custom_id (foreign/missing metadata)", () => {
    const event = normalizePaypalEvent(captureEvent({ custom_id: undefined }));
    expect(event).toMatchObject({
      provider: "paypal",
      eventId: "WH-EVT-1",
      outcome: "ignored",
    });
    expect(event?.orderId).toBeUndefined();
  });

  it("ignores a capture whose custom_id is not a valid Gemprint order id", () => {
    for (const customId of ["", "abc", "0", "-3", "uuid-1234"]) {
      const event = normalizePaypalEvent(captureEvent({ custom_id: customId }));
      expect(event?.outcome).toBe("ignored");
      expect(event?.orderId).toBeUndefined();
    }
  });

  it("ignores every other event type", () => {
    const event = normalizePaypalEvent({
      id: "WH-EVT-2",
      event_type: "CHECKOUT.ORDER.APPROVED",
      resource: { id: "ORDER-1" },
    });
    expect(event).toEqual({
      provider: "paypal",
      eventId: "WH-EVT-2",
      reference: "ORDER-1",
      outcome: "ignored",
      rawType: "CHECKOUT.ORDER.APPROVED",
    });
  });

  it("leaves gross undefined when the capture amount is missing", () => {
    const event = normalizePaypalEvent(
      captureEvent({ amount: { currency_code: "CAD" } })
    );
    expect(event?.outcome).toBe("paid");
    expect(event?.gross).toBeUndefined();
  });

  it("carries a non-CAD currency through for reconciliation", () => {
    const event = normalizePaypalEvent(
      captureEvent({ amount: { currency_code: "USD", value: "100.00" } })
    );
    expect(event?.currency).toBe("usd");
    expect(event?.gross).toBe(100);
  });

  it("returns null when the event id is missing", () => {
    expect(normalizePaypalEvent({ ...captureEvent(), id: "" })).toBeNull();
  });

  it("marks a CHECKOUT.ORDER.APPROVED with our custom_id for server capture", () => {
    const event = normalizePaypalEvent({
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
    });
    expect(event).toEqual({
      provider: "paypal",
      eventId: "WH-APPROVED-1",
      orderId: "42",
      orderNumber: "GEM-1530",
      reference: "ORDER-1",
      outcome: "ignored",
      rawType: "CHECKOUT.ORDER.APPROVED",
    });
  });

  it("falls back to invoice_id for an approved order without our custom_id", () => {
    const event = normalizePaypalEvent({
      id: "WH-APPROVED-2",
      event_type: "CHECKOUT.ORDER.APPROVED",
      resource: {
        id: "ORDER-2",
        purchase_units: [{ custom_id: "foreign", invoice_id: "GEM-1531" }],
      },
    });
    expect(event).toMatchObject({
      outcome: "ignored",
      orderNumber: "GEM-1531",
      reference: "ORDER-2",
      rawType: "CHECKOUT.ORDER.APPROVED",
    });
    expect(event?.orderId).toBeUndefined();
  });

  it("ignores an approved order with no Gemprint identity", () => {
    const event = normalizePaypalEvent({
      id: "WH-APPROVED-3",
      event_type: "CHECKOUT.ORDER.APPROVED",
      resource: { id: "ORDER-3", purchase_units: [] },
    });
    expect(event).toEqual({
      provider: "paypal",
      eventId: "WH-APPROVED-3",
      reference: "ORDER-3",
      outcome: "ignored",
      rawType: "CHECKOUT.ORDER.APPROVED",
    });
  });

  it("reduces PAYMENT.CAPTURE.DENIED with our order id to a failed (non-paid) event", () => {
    const event = normalizePaypalEvent({
      id: "WH-DENIED-1",
      event_type: "PAYMENT.CAPTURE.DENIED",
      resource: {
        id: "CAP-2",
        custom_id: "42",
        invoice_id: "GEM-1530",
        status: "DENIED",
        amount: { currency_code: "CAD", value: "150.86" },
      },
    });
    expect(event).toEqual({
      provider: "paypal",
      eventId: "WH-DENIED-1",
      orderId: "42",
      reference: "CAP-2",
      outcome: "failed",
      gross: 150.86,
      currency: "cad",
      rawType: "PAYMENT.CAPTURE.DENIED",
    });
  });

  it("reduces PAYMENT.CAPTURE.PENDING with our order id to an ignored (non-paid) event", () => {
    const event = normalizePaypalEvent({
      id: "WH-PENDING-1",
      event_type: "PAYMENT.CAPTURE.PENDING",
      resource: {
        id: "CAP-3",
        custom_id: "42",
        status: "PENDING",
        amount: { currency_code: "USD", value: "100.00" },
      },
    });
    expect(event).toEqual({
      provider: "paypal",
      eventId: "WH-PENDING-1",
      orderId: "42",
      reference: "CAP-3",
      outcome: "ignored",
      gross: 100,
      currency: "usd",
      rawType: "PAYMENT.CAPTURE.PENDING",
    });
  });

  it("never reduces a pending or denied capture to paid", () => {
    for (const rawType of [
      "PAYMENT.CAPTURE.PENDING",
      "PAYMENT.CAPTURE.DENIED",
    ]) {
      const event = normalizePaypalEvent({
        id: `WH-${rawType}`,
        event_type: rawType,
        resource: {
          id: "CAP-9",
          custom_id: "42",
          amount: { currency_code: "CAD", value: "150.86" },
        },
      });
      expect(event?.outcome).not.toBe("paid");
    }
  });

  it("ignores a pending/denied capture with missing or invalid custom_id", () => {
    for (const rawType of [
      "PAYMENT.CAPTURE.PENDING",
      "PAYMENT.CAPTURE.DENIED",
    ]) {
      for (const customId of [undefined, "", "abc", "0"]) {
        const event = normalizePaypalEvent({
          id: `WH-${rawType}-${customId ?? "missing"}`,
          event_type: rawType,
          resource: {
            id: "CAP-10",
            custom_id: customId,
            amount: { currency_code: "CAD", value: "10.00" },
          },
        });
        expect(event?.outcome).toBe("ignored");
        expect(event?.orderId).toBeUndefined();
      }
    }
  });

  it("leaves gross and currency undefined for a pending/denied capture without an amount", () => {
    for (const rawType of [
      "PAYMENT.CAPTURE.PENDING",
      "PAYMENT.CAPTURE.DENIED",
    ]) {
      const event = normalizePaypalEvent({
        id: `WH-${rawType}-noamount`,
        event_type: rawType,
        resource: { id: "CAP-11", custom_id: "42" },
      });
      expect(event?.gross).toBeUndefined();
      expect(event?.currency).toBeUndefined();
      expect(event?.outcome).not.toBe("paid");
    }
  });
});

describe("paypalProvider.verifyAndParseWebhook", () => {
  const WEBHOOK_EVENT = {
    id: "WH-EVT-1",
    event_type: "PAYMENT.CAPTURE.COMPLETED",
    resource: {
      id: "CAP-1",
      custom_id: "42",
      invoice_id: "GEM-1530",
      status: "COMPLETED",
      amount: { currency_code: "CAD", value: "150.86" },
    },
  };

  const TRANSMISSION_HEADERS: Record<string, string> = {
    "paypal-transmission-id": "tx-1",
    "paypal-transmission-time": "2026-01-01T00:00:00Z",
    "paypal-transmission-sig": "sig-1",
    "paypal-cert-url": "https://api.paypal.com/v1/certs/cert.pem",
    "paypal-auth-algo": "SHA256withRSA",
  };

  function signedRequest(
    body: unknown = WEBHOOK_EVENT,
    omit: string[] = []
  ): { request: Request; rawBody: string } {
    const headers = new Headers();
    for (const [key, value] of Object.entries(TRANSMISSION_HEADERS)) {
      if (omit.includes(key)) continue;
      headers.set(key, value);
    }
    const rawBody = JSON.stringify(body);
    return {
      request: new Request("http://localhost/api/payments/webhook/paypal", {
        method: "POST",
        headers,
        body: rawBody,
      }),
      rawBody,
    };
  }

  function verifyFetchMock(
    verificationStatus: string | null = "SUCCESS"
  ): void {
    mocks.fetch.mockImplementation(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith("/v1/oauth2/token")) {
        return jsonResponse({ access_token: ACCESS_TOKEN });
      }
      if (url.endsWith("/v1/notifications/verify-webhook-signature")) {
        return jsonResponse({
          verification_status: verificationStatus,
        });
      }
      throw new Error(`unexpected fetch: ${url}`);
    });
  }

  it("verifies the delivery server-side and returns the normalized paid event", async () => {
    verifyFetchMock("SUCCESS");
    const { request, rawBody } = signedRequest();

    const event = await paypalProvider.verifyAndParseWebhook?.(
      request,
      rawBody
    );

    expect(event).toEqual({
      provider: "paypal",
      eventId: "WH-EVT-1",
      orderId: "42",
      reference: "CAP-1",
      outcome: "paid",
      gross: 150.86,
      currency: "cad",
      rawType: "PAYMENT.CAPTURE.COMPLETED",
    });

    const [verifyUrl, verifyInit] = mocks.fetch.mock.calls[1];
    expect(verifyUrl).toBe(
      "https://api-m.sandbox.paypal.com/v1/notifications/verify-webhook-signature"
    );
    expect(verifyInit.headers.Authorization).toBe(`Bearer ${ACCESS_TOKEN}`);
    const verifyBody = JSON.parse(verifyInit.body as string);
    expect(verifyBody).toMatchObject({
      auth_algo: TRANSMISSION_HEADERS["paypal-auth-algo"],
      cert_url: TRANSMISSION_HEADERS["paypal-cert-url"],
      transmission_id: TRANSMISSION_HEADERS["paypal-transmission-id"],
      transmission_sig: TRANSMISSION_HEADERS["paypal-transmission-sig"],
      transmission_time: TRANSMISSION_HEADERS["paypal-transmission-time"],
      webhook_id: "WH-WEBHOOK-ID-1",
      webhook_event: WEBHOOK_EVENT,
    });
  });

  it("returns null when any transmission header is missing", async () => {
    verifyFetchMock("SUCCESS");
    for (const header of Object.keys(TRANSMISSION_HEADERS)) {
      const { request, rawBody } = signedRequest(WEBHOOK_EVENT, [header]);
      const event = await paypalProvider.verifyAndParseWebhook?.(
        request,
        rawBody
      );
      expect(event).toBeNull();
    }
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("returns null when PAYPAL_WEBHOOK_ID is missing (fail closed)", async () => {
    stubCredentials();
    vi.stubEnv("PAYPAL_WEBHOOK_ID", "");
    verifyFetchMock("SUCCESS");
    const { request, rawBody } = signedRequest();

    const event = await paypalProvider.verifyAndParseWebhook?.(
      request,
      rawBody
    );
    expect(event).toBeNull();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("returns null when the verify API rejects the signature", async () => {
    verifyFetchMock("FAILURE");
    const { request, rawBody } = signedRequest();

    const event = await paypalProvider.verifyAndParseWebhook?.(
      request,
      rawBody
    );
    expect(event).toBeNull();
  });

  it("returns null when the verify API answers with an error status", async () => {
    mocks.fetch.mockImplementation(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith("/v1/oauth2/token")) {
        return jsonResponse({ access_token: ACCESS_TOKEN });
      }
      return jsonResponse({ error: "invalid_token" }, 401);
    });
    const { request, rawBody } = signedRequest();

    const event = await paypalProvider.verifyAndParseWebhook?.(
      request,
      rawBody
    );
    expect(event).toBeNull();
  });

  it("returns null when the token exchange fails", async () => {
    mocks.fetch.mockResolvedValue(
      jsonResponse({ error: "invalid_client" }, 401)
    );
    const { request, rawBody } = signedRequest();

    const event = await paypalProvider.verifyAndParseWebhook?.(
      request,
      rawBody
    );
    expect(event).toBeNull();
  });

  it("returns null on a network failure during verification", async () => {
    mocks.fetch.mockRejectedValue(new Error("network down"));
    const { request, rawBody } = signedRequest();

    const event = await paypalProvider.verifyAndParseWebhook?.(
      request,
      rawBody
    );
    expect(event).toBeNull();
  });

  it("returns null for a malformed JSON body", async () => {
    verifyFetchMock("SUCCESS");
    const { request } = signedRequest();

    const event = await paypalProvider.verifyAndParseWebhook?.(request, "{not");
    expect(event).toBeNull();
  });

  it("returns an ignored event for a verified foreign capture", async () => {
    verifyFetchMock("SUCCESS");
    const foreign = {
      id: "WH-EVT-9",
      event_type: "PAYMENT.CAPTURE.COMPLETED",
      resource: {
        id: "CAP-9",
        custom_id: "someone-elses-id",
        amount: { currency_code: "CAD", value: "10.00" },
      },
    };
    const { request, rawBody } = signedRequest(foreign);

    const event = await paypalProvider.verifyAndParseWebhook?.(
      request,
      rawBody
    );
    expect(event).toMatchObject({
      provider: "paypal",
      eventId: "WH-EVT-9",
      outcome: "ignored",
    });
    expect(event?.orderId).toBeUndefined();
  });

  it("returns an ignored event for a verified unhandled event type", async () => {
    verifyFetchMock("SUCCESS");
    const { request, rawBody } = signedRequest({
      id: "WH-EVT-10",
      event_type: "CHECKOUT.ORDER.APPROVED",
      resource: { id: "ORDER-1" },
    });

    const event = await paypalProvider.verifyAndParseWebhook?.(
      request,
      rawBody
    );
    expect(event).toMatchObject({
      provider: "paypal",
      outcome: "ignored",
      rawType: "CHECKOUT.ORDER.APPROVED",
    });
  });
});

describe("resolveApprovedPaypalWebhook", () => {
  function approvedEvent(): NormalizedPaymentEvent {
    return {
      provider: "paypal",
      eventId: "WH-APPROVED-1",
      orderId: "42",
      orderNumber: "GEM-1530",
      reference: "PAYPAL-ORDER-1",
      outcome: "ignored",
      rawType: "CHECKOUT.ORDER.APPROVED",
    };
  }

  it("does not capture an order that is not pending", async () => {
    for (const paymentStatus of ["unpaid", "paid", "failed", "refunded"]) {
      vi.clearAllMocks();
      mocks.getPayload.mockResolvedValue({
        findByID: vi.fn(async () => ({
          id: 42,
          orderNumber: "GEM-1530",
          totals: { total: 150.86 },
          paymentStatus,
        })),
      });

      const event = approvedEvent();
      const result = await resolveApprovedPaypalWebhook(event);

      expect(result).toEqual(event);
      expect(mocks.fetch).not.toHaveBeenCalled();
    }
  });

  it("captures a pending order", async () => {
    mocks.getPayload.mockResolvedValue({
      findByID: vi.fn(async () => ({
        id: 42,
        orderNumber: "GEM-1530",
        totals: { total: 150.86 },
        paymentStatus: "pending",
        paymentProvider: "paypal",
        paymentReference: "PAYPAL-ORDER-1",
      })),
    });
    mocks.fetch.mockImplementation(
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        if (url.endsWith("/v1/oauth2/token")) {
          return jsonResponse({ access_token: ACCESS_TOKEN });
        }
        if (
          url.endsWith("/v2/checkout/orders/PAYPAL-ORDER-1") &&
          method === "GET"
        ) {
          return jsonResponse({
            id: "PAYPAL-ORDER-1",
            status: "APPROVED",
            purchase_units: [
              {
                custom_id: "42",
                invoice_id: "GEM-1530",
                amount: { currency_code: "CAD", value: "150.86" },
              },
            ],
          });
        }
        if (
          url.endsWith("/v2/checkout/orders/PAYPAL-ORDER-1/capture") &&
          method === "POST"
        ) {
          return jsonResponse({
            id: "PAYPAL-ORDER-1",
            status: "COMPLETED",
            purchase_units: [
              {
                custom_id: "42",
                invoice_id: "GEM-1530",
                amount: { currency_code: "CAD", value: "150.86" },
                payments: {
                  captures: [
                    {
                      id: "CAP-1",
                      status: "COMPLETED",
                      amount: { currency_code: "CAD", value: "150.86" },
                    },
                  ],
                },
              },
            ],
          });
        }
        throw new Error(`unexpected fetch: ${url}`);
      }
    );

    const event = approvedEvent();
    const result = await resolveApprovedPaypalWebhook(event);

    expect(result).toMatchObject({
      provider: "paypal",
      orderId: "42",
      reference: "CAP-1",
      outcome: "paid",
      gross: 150.86,
      currency: "cad",
    });
  });

  it("ignores an approved order when the Gemprint order is not on the PayPal rail", async () => {
    mocks.getPayload.mockResolvedValue({
      findByID: vi.fn(async () => ({
        id: 42,
        orderNumber: "GEM-1530",
        totals: { total: 150.86 },
        paymentStatus: "pending",
        paymentProvider: "stripe",
        paymentReference: "PAYPAL-ORDER-1",
      })),
    });

    const event = approvedEvent();
    const result = await resolveApprovedPaypalWebhook(event);

    expect(result).toEqual(event);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("ignores a stale approved PayPal order whose id no longer matches the order reference", async () => {
    mocks.getPayload.mockResolvedValue({
      findByID: vi.fn(async () => ({
        id: 42,
        orderNumber: "GEM-1530",
        totals: { total: 150.86 },
        paymentStatus: "pending",
        paymentProvider: "paypal",
        paymentReference: "PAYPAL-ORDER-NEWER",
      })),
    });

    const event = approvedEvent();
    const result = await resolveApprovedPaypalWebhook(event);

    expect(result).toEqual(event);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("returns the event unchanged without capturing when the approved amount mismatches", async () => {
    mocks.getPayload.mockResolvedValue({
      findByID: vi.fn(async () => ({
        id: 42,
        orderNumber: "GEM-1530",
        totals: { total: 150.86 },
        paymentStatus: "pending",
        paymentProvider: "paypal",
        paymentReference: "PAYPAL-ORDER-1",
      })),
    });
    mocks.fetch.mockImplementation(
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        if (url.endsWith("/v1/oauth2/token")) {
          return jsonResponse({ access_token: ACCESS_TOKEN });
        }
        if (
          url.endsWith("/v2/checkout/orders/PAYPAL-ORDER-1") &&
          method === "GET"
        ) {
          return jsonResponse({
            id: "PAYPAL-ORDER-1",
            status: "APPROVED",
            purchase_units: [
              {
                custom_id: "42",
                invoice_id: "GEM-1530",
                amount: { currency_code: "CAD", value: "999.99" },
              },
            ],
          });
        }
        throw new Error(`unexpected fetch: ${url}`);
      }
    );

    const event = approvedEvent();
    const result = await resolveApprovedPaypalWebhook(event);

    expect(result).toEqual(event);
    expect(
      mocks.fetch.mock.calls.some(([url]) => String(url).endsWith("/capture"))
    ).toBe(false);
  });

  it("reduces a permanently declined capture to a failed attempt", async () => {
    mocks.getPayload.mockResolvedValue({
      findByID: vi.fn(async () => ({
        id: 42,
        orderNumber: "GEM-1530",
        totals: { total: 150.86 },
        paymentStatus: "pending",
        paymentProvider: "paypal",
        paymentReference: "PAYPAL-ORDER-1",
      })),
    });
    mocks.fetch.mockImplementation(
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        if (url.endsWith("/v1/oauth2/token")) {
          return jsonResponse({ access_token: ACCESS_TOKEN });
        }
        if (
          url.endsWith("/v2/checkout/orders/PAYPAL-ORDER-1") &&
          method === "GET"
        ) {
          return jsonResponse({
            id: "PAYPAL-ORDER-1",
            status: "APPROVED",
            purchase_units: [
              {
                custom_id: "42",
                invoice_id: "GEM-1530",
                amount: { currency_code: "CAD", value: "150.86" },
              },
            ],
          });
        }
        if (url.endsWith("/capture") && method === "POST") {
          return jsonResponse(
            {
              name: "UNPROCESSABLE_ENTITY",
              details: [{ issue: "TRANSACTION_REFUSED" }],
            },
            422
          );
        }
        throw new Error(`unexpected fetch: ${url}`);
      }
    );

    const event = approvedEvent();
    const result = await resolveApprovedPaypalWebhook(event);

    expect(result).toMatchObject({
      provider: "paypal",
      eventId: "WH-APPROVED-1",
      orderId: "42",
      reference: "PAYPAL-ORDER-1",
      outcome: "failed",
      gross: 150.86,
      currency: "cad",
    });
  });

  it("throws when the capture fails transiently", async () => {
    mocks.getPayload.mockResolvedValue({
      findByID: vi.fn(async () => ({
        id: 42,
        orderNumber: "GEM-1530",
        totals: { total: 150.86 },
        paymentStatus: "pending",
        paymentProvider: "paypal",
        paymentReference: "PAYPAL-ORDER-1",
      })),
    });
    mocks.fetch.mockImplementation(
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        if (url.endsWith("/v1/oauth2/token")) {
          return jsonResponse({ access_token: ACCESS_TOKEN });
        }
        if (
          url.endsWith("/v2/checkout/orders/PAYPAL-ORDER-1") &&
          method === "GET"
        ) {
          return jsonResponse({
            id: "PAYPAL-ORDER-1",
            status: "APPROVED",
            purchase_units: [
              {
                custom_id: "42",
                invoice_id: "GEM-1530",
                amount: { currency_code: "CAD", value: "150.86" },
              },
            ],
          });
        }
        if (url.endsWith("/capture") && method === "POST") {
          return jsonResponse({ name: "INTERNAL_SERVER_ERROR" }, 500);
        }
        throw new Error(`unexpected fetch: ${url}`);
      }
    );

    const event = approvedEvent();
    await expect(resolveApprovedPaypalWebhook(event)).rejects.toThrow(
      "paypal approved order capture failed"
    );
  });
});
