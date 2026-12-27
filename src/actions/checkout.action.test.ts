/**
 * Focused integration test for the checkout server action.
 *
 * `placeOrder` is the only server-side path that turns a signed-in customer's
 * cart into a Payload `orders` row. This test drives that action end-to-end at
 * the logic boundary: the Payload local API and the SinaLite quote are mocked,
 * but the real `checkout` helpers (shipping bands, HST, order-number
 * sequencing, input validation) and the action's own wiring run untouched.
 *
 * It exists because the full storefront flow needs a Postgres database and a
 * browser session, which are not available in the local test harness.
 */

import { hashClaimToken } from "@/lib/upload-token";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getPayload: vi.fn(),
  getCurrentCustomer: vi.fn(),
  getPricing: vi.fn(),
  quoteStorefrontLine: vi.fn(),
}));

vi.mock("payload", async (importOriginal) => {
  const actual = await importOriginal<typeof import("payload")>();
  return { ...actual, getPayload: mocks.getPayload };
});
vi.mock("@/lib/customer-auth", () => ({
  getCurrentCustomer: mocks.getCurrentCustomer,
}));
vi.mock("@/lib/payload-data", () => ({ getPricing: mocks.getPricing }));
vi.mock("@/lib/order-pricing", () => ({
  quoteStorefrontLine: mocks.quoteStorefrontLine,
}));

import { placeOrder } from "./checkout";

const SIGNED_IN_CUSTOMER = {
  id: 10,
  name: "Jane Doe",
  email: "jane@example.com",
  phone: "416-555-1234",
  client: 42,
  emailVerified: true,
};

const VALID_PAYLOAD = {
  lines: [
    {
      productId: 1,
      variantId: "2",
      optionIds: [542, 9, 30, 140, 133, 540],
      quantity: 250,
      artworkEmailRequired: true,
      notes: "Please call before printing.",
    },
  ],
  contact: {
    name: "Jane Doe",
    email: "jane@example.com",
    phone: "416-555-1234",
  },
  shippingAddress: {
    recipient: "Jane Doe",
    line1: "315 Lambertlodge Ave",
    city: "Toronto",
    province: "ON",
    postalCode: "M6G 3Y9",
    country: "Canada",
  },
};

type OrderCreateCall = {
  collection: string;
  data: Record<string, unknown>;
};

function makePayload(
  overrides: {
    existingOrderNumbers?: string[];
    existingAddresses?: Record<string, unknown>[];
    printFile?: Record<string, unknown> | null;
    printFileOrders?: Array<{ client: number; printFileId: number }>;
  } = {}
) {
  const calls: {
    create: OrderCreateCall[];
    update: Array<{
      collection: string;
      id: number;
      data: Record<string, unknown>;
    }>;
    find: Array<{ collection: string; where: Record<string, unknown> }>;
  } = { create: [], update: [], find: [] };

  const payload = {
    create: vi.fn(
      async (args: { collection: string; data: Record<string, unknown> }) => {
        calls.create.push(args);
        if (args.collection === "orders") {
          return { id: 999, orderNumber: args.data.orderNumber as string };
        }
        if (args.collection === "addresses") {
          return { id: 500 };
        }
        return { id: 1 };
      }
    ),
    update: vi.fn(
      async (args: {
        collection: string;
        id: number;
        data: Record<string, unknown>;
      }) => {
        calls.update.push(args);
        return { id: args.id };
      }
    ),
    find: vi.fn(
      async (args: { collection: string; where: Record<string, unknown> }) => {
        calls.find.push(args);
        if (args.collection === "orders") {
          const where = args.where as {
            client?: { equals?: number };
            "items.printFile"?: { equals?: number };
          };
          if (where["items.printFile"]) {
            const match = (overrides.printFileOrders ?? []).some(
              (order) =>
                order.client === where.client?.equals &&
                order.printFileId === where["items.printFile"]?.equals
            );
            return { docs: match ? [{ id: 1 }] : [] };
          }
          return {
            docs: (overrides.existingOrderNumbers ?? []).map((orderNumber) => ({
              orderNumber,
            })),
          };
        }
        if (args.collection === "addresses") {
          return { docs: overrides.existingAddresses ?? [] };
        }
        return { docs: [] };
      }
    ),
    findByID: vi.fn(async () => overrides.printFile ?? null),
  };

  return { payload, calls };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getCurrentCustomer.mockResolvedValue(SIGNED_IN_CUSTOMER);
  mocks.getPricing.mockResolvedValue({
    shippingFlatRateGTA: 20,
    shippingFlatRateOntario: 25,
    shippingFlatRateOutsideOntario: 75,
    freeShippingThreshold: 250,
  });
  mocks.quoteStorefrontLine.mockResolvedValue({
    ok: true,
    product: {
      id: 1,
      name: "Business Cards 14pt + AQ",
      shippingSurcharge: 0,
    },
    unitPrice: 100,
    designFee: 25,
    currency: "CAD",
    fullOptionIds: [542, 9, 30, 140, 133, 540],
    optionLabels: ["3.5 x 1.75", "250", "1 Side", "2-3 days", "Gloss AQ", "NO"],
  });
});

describe("placeOrder (signed-in customer -> orders row)", () => {
  it("creates a Payload orders row with server-computed totals for a signed-in customer", async () => {
    const { payload, calls } = makePayload();
    mocks.getPayload.mockResolvedValue(payload);

    const result = await placeOrder(VALID_PAYLOAD);

    expect(result).toEqual({
      ok: true,
      orderId: 999,
      orderNumber: "GEM-1530",
      totals: { subtotal: 100, tax: 15.6, shipping: 20, total: 135.6 },
    });

    const orderCreate = calls.create.find((c) => c.collection === "orders");
    expect(orderCreate).toBeDefined();
    expect(orderCreate?.data).toMatchObject({
      client: 42,
      channel: "site",
      jobStatus: "quote",
      invoiceStatus: "none",
      orderNumber: "GEM-1530",
      billingAddress: 500,
      shippingAddress: 500,
      totals: { subtotal: 100, tax: 15.6, shipping: 20, total: 135.6 },
    });
    const items = orderCreate?.data.items as Record<string, unknown>[];
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      product: 1,
      quantity: 250,
      unitPrice: 0.4,
      lineTotal: 100,
      priceSource: "catalog",
    });

    const addressCreate = calls.create.find(
      (c) => c.collection === "addresses"
    );
    expect(addressCreate?.data).toMatchObject({
      client: 42,
      label: "shipping",
      recipient: "Jane Doe",
      line1: "315 Lambertlodge Ave",
      city: "Toronto",
      province: "ON",
      postalCode: "M6G 3Y9",
      country: "Canada",
    });

    const addressCreates = calls.create.filter(
      (c) => c.collection === "addresses"
    );
    expect(addressCreates.map((c) => c.data.label)).toEqual([
      "shipping",
      "billing",
    ]);

    // The contact fields are written back to the customer's own row.
    expect(calls.update).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          collection: "customers",
          id: 10,
          data: { name: "Jane Doe", phone: "416-555-1234" },
        }),
      ])
    );
  });

  it("adds the category design fee to the taxable subtotal and order item when chosen", async () => {
    const { payload, calls } = makePayload();
    mocks.getPayload.mockResolvedValue(payload);

    const result = await placeOrder({
      ...VALID_PAYLOAD,
      lines: [{ ...VALID_PAYLOAD.lines[0], designService: true }],
    });

    // Subtotal = print 100 + design 25; HST 13% on (125 + 20 shipping).
    expect(result).toEqual({
      ok: true,
      orderId: 999,
      orderNumber: "GEM-1530",
      totals: { subtotal: 125, tax: 18.85, shipping: 20, total: 163.85 },
    });

    const orderCreate = calls.create.find((c) => c.collection === "orders");
    expect(orderCreate?.data.totals).toEqual({
      subtotal: 125,
      tax: 18.85,
      shipping: 20,
      total: 163.85,
    });
    const items = orderCreate?.data.items as Record<string, unknown>[];
    expect(items[0]).toMatchObject({
      unitPrice: 0.4,
      lineTotal: 100,
      designFee: 25,
    });
  });

  it("records designFee 0 and leaves totals unchanged when design service is off", async () => {
    const { payload, calls } = makePayload();
    mocks.getPayload.mockResolvedValue(payload);

    const result = await placeOrder(VALID_PAYLOAD);

    expect(result).toMatchObject({
      ok: true,
      totals: { subtotal: 100, tax: 15.6, shipping: 20, total: 135.6 },
    });
    const orderCreate = calls.create.find((c) => c.collection === "orders");
    const items = orderCreate?.data.items as Record<string, unknown>[];
    expect(items[0].designFee).toBe(0);
  });

  it("never trusts a client design fee amount", async () => {
    const { payload, calls } = makePayload();
    mocks.getPayload.mockResolvedValue(payload);

    const result = await placeOrder({
      ...VALID_PAYLOAD,
      lines: [
        { ...VALID_PAYLOAD.lines[0], designService: true, designFee: 0.01 },
      ],
    });

    expect(result).toMatchObject({
      ok: true,
      totals: { subtotal: 125 },
    });
    const orderCreate = calls.create.find((c) => c.collection === "orders");
    const items = orderCreate?.data.items as Record<string, unknown>[];
    expect(items[0].designFee).toBe(25);
  });

  it("applies separate category fees per line and taxes the combined subtotal", async () => {
    const { payload, calls } = makePayload();
    mocks.getPayload.mockResolvedValue(payload);
    mocks.quoteStorefrontLine
      .mockResolvedValueOnce({
        ok: true,
        product: { id: 1, name: "Business Cards", shippingSurcharge: 0 },
        unitPrice: 100,
        designFee: 25,
        currency: "CAD",
        fullOptionIds: [1],
        optionLabels: ["A"],
      })
      .mockResolvedValueOnce({
        ok: true,
        product: { id: 2, name: "Flyers", shippingSurcharge: 0 },
        unitPrice: 50,
        designFee: 40,
        currency: "CAD",
        fullOptionIds: [2],
        optionLabels: ["B"],
      });

    const result = await placeOrder({
      ...VALID_PAYLOAD,
      lines: [
        { ...VALID_PAYLOAD.lines[0], designService: true },
        {
          ...VALID_PAYLOAD.lines[0],
          productId: 2,
          optionIds: [2],
          designService: true,
        },
      ],
    });

    // Subtotal = (100 + 25) + (50 + 40) = 215; shipping 20 -> HST on 235.
    expect(result).toMatchObject({
      ok: true,
      totals: { subtotal: 215, tax: 30.55, shipping: 20, total: 265.55 },
    });
    const orderCreate = calls.create.find((c) => c.collection === "orders");
    const items = orderCreate?.data.items as Record<string, unknown>[];
    expect(items.map((item) => item.designFee)).toEqual([25, 40]);
  });

  it("sequences the next GEM order number after existing online orders", async () => {
    const { payload, calls } = makePayload({
      existingOrderNumbers: ["GEM-1530", "GEM-1531"],
    });
    mocks.getPayload.mockResolvedValue(payload);

    const result = await placeOrder(VALID_PAYLOAD);

    expect(result).toMatchObject({ ok: true, orderNumber: "GEM-1532" });
    const ordersFind = calls.find.find((c) => c.collection === "orders");
    expect(ordersFind?.where).toEqual({
      orderNumber: { like: "GEM-%" },
    });
  });

  it("starts at GEM-1530 on an empty table and ignores legacy GP numbers", async () => {
    const { payload } = makePayload({
      existingOrderNumbers: ["GP-2026-0001", "GP-2026-0002"],
    });
    mocks.getPayload.mockResolvedValue(payload);

    const result = await placeOrder(VALID_PAYLOAD);

    expect(result).toMatchObject({ ok: true, orderNumber: "GEM-1530" });
  });

  it("refuses anonymous checkout before touching the orders collection", async () => {
    const { payload, calls } = makePayload();
    mocks.getPayload.mockResolvedValue(payload);
    mocks.getCurrentCustomer.mockResolvedValue(null);

    const result = await placeOrder(VALID_PAYLOAD);

    expect(result).toEqual({
      ok: false,
      error: "Please sign in to place an order.",
    });
    expect(calls.create.find((c) => c.collection === "orders")).toBeUndefined();
  });

  it("accepts checkout to an address outside Ontario at the $75 flat rate", async () => {
    const { payload, calls } = makePayload();
    mocks.getPayload.mockResolvedValue(payload);

    const result = await placeOrder({
      ...VALID_PAYLOAD,
      shippingAddress: {
        ...VALID_PAYLOAD.shippingAddress,
        city: "Vancouver",
        province: "BC",
        postalCode: "V6B 1A1",
      },
    });

    // Subtotal 100 + shipping 75 -> HST 13% on 175 = 22.75; total 197.75.
    expect(result).toEqual({
      ok: true,
      orderId: 999,
      orderNumber: "GEM-1530",
      totals: {
        subtotal: 100,
        tax: 22.75,
        shipping: 75,
        total: 197.75,
      },
    });
    const orderCreate = calls.create.find((c) => c.collection === "orders");
    expect(orderCreate?.data.totals).toEqual({
      subtotal: 100,
      tax: 22.75,
      shipping: 75,
      total: 197.75,
    });
  });

  it("rejects a malformed postal code at the validation boundary", async () => {
    const { payload } = makePayload();
    mocks.getPayload.mockResolvedValue(payload);

    const result = await placeOrder({
      ...VALID_PAYLOAD,
      shippingAddress: {
        ...VALID_PAYLOAD.shippingAddress,
        postalCode: "90210",
      },
    });

    expect(result).toEqual({
      ok: false,
      error: "Your checkout details are incomplete or invalid.",
    });
  });

  it("stores distinct shipping and billing rows and links them when billing differs", async () => {
    let nextAddressId = 0;
    const payload = {
      create: vi.fn(
        async (args: { collection: string; data: Record<string, unknown> }) => {
          if (args.collection === "orders") {
            return { id: 999, orderNumber: args.data.orderNumber as string };
          }
          if (args.collection === "addresses") {
            nextAddressId += 1;
            return { id: nextAddressId };
          }
          return { id: 1 };
        }
      ),
      update: vi.fn(async () => ({ id: 1 })),
      find: vi.fn(async (args: { collection: string }) => {
        if (args.collection === "orders") return { docs: [] };
        if (args.collection === "addresses") return { docs: [] };
        return { docs: [] };
      }),
      findByID: vi.fn(async () => null),
    };
    mocks.getPayload.mockResolvedValue(payload);

    const result = await placeOrder({
      ...VALID_PAYLOAD,
      billingSameAsShipping: false,
      billingAddress: {
        recipient: "Jane Doe",
        line1: "1 Yonge St",
        city: "Toronto",
        province: "ON",
        postalCode: "M5E 1W7",
        country: "Canada",
      },
    });

    expect(result.ok).toBe(true);

    const addressCreates = payload.create.mock.calls
      .filter((call) => call[0].collection === "addresses")
      .map((call) => call[0].data as Record<string, unknown>);
    expect(addressCreates.map((address) => address.label)).toEqual([
      "shipping",
      "billing",
    ]);
    expect(addressCreates[0].line1).toBe("315 Lambertlodge Ave");
    expect(addressCreates[1].line1).toBe("1 Yonge St");

    const orderCreate = payload.create.mock.calls.find(
      (call) => call[0].collection === "orders"
    );
    expect(orderCreate?.[0].data).toMatchObject({
      shippingAddress: 1,
      billingAddress: 2,
    });
  });
});

describe("placeOrder (artwork ownership token verification)", () => {
  const token = "the-uploader-token";
  const printFile = { id: 42, claimToken: hashClaimToken(token) };

  function payloadWithPrintFile(
    overrides: {
      printFileId?: number | null;
      uploadToken?: string | null;
    } = {}
  ) {
    return {
      ...VALID_PAYLOAD,
      lines: [
        {
          productId: 1,
          variantId: "2",
          optionIds: [542, 9, 30, 140, 133, 540],
          quantity: 250,
          printFileId: "printFileId" in overrides ? overrides.printFileId : 42,
          uploadToken:
            "uploadToken" in overrides ? overrides.uploadToken : token,
        },
      ],
    };
  }

  it("attaches the file when the supplied token matches the stored hash", async () => {
    const { payload, calls } = makePayload({ printFile });
    mocks.getPayload.mockResolvedValue(payload);

    const result = await placeOrder(payloadWithPrintFile({}));

    expect(result.ok).toBe(true);
    const orderCreate = calls.create.find((c) => c.collection === "orders");
    const items = orderCreate?.data.items as Record<string, unknown>[];
    expect(items[0]).toMatchObject({ printFile: 42 });
  });

  it("rejects a wrong token and does not create an order", async () => {
    const { payload, calls } = makePayload({ printFile });
    mocks.getPayload.mockResolvedValue(payload);

    const result = await placeOrder(
      payloadWithPrintFile({ uploadToken: "someone-elses-token" })
    );

    expect(result).toEqual({
      ok: false,
      error:
        "An attached artwork file could not be verified — please re-upload it.",
    });
    expect(calls.create.find((c) => c.collection === "orders")).toBeUndefined();
  });

  it("rejects a missing token and does not create an order", async () => {
    const { payload, calls } = makePayload({ printFile });
    mocks.getPayload.mockResolvedValue(payload);

    const result = await placeOrder(
      payloadWithPrintFile({ uploadToken: null })
    );

    expect(result).toEqual({
      ok: false,
      error:
        "An attached artwork file could not be verified — please re-upload it.",
    });
    expect(calls.create.find((c) => c.collection === "orders")).toBeUndefined();
  });

  it("rejects an unknown file id and does not create an order", async () => {
    const { payload, calls } = makePayload({ printFile: null });
    mocks.getPayload.mockResolvedValue(payload);

    const result = await placeOrder(payloadWithPrintFile({}));

    expect(result).toEqual({
      ok: false,
      error:
        "An attached artwork file could not be found — please re-upload it.",
    });
    expect(calls.create.find((c) => c.collection === "orders")).toBeUndefined();
  });
});

describe("placeOrder (reused prior artwork ownership)", () => {
  const token = "the-uploader-token";

  function payloadWithPrintFile(overrides: {
    printFileId?: number | null;
    uploadToken?: string | null;
    notes?: string | null;
  }) {
    return {
      ...VALID_PAYLOAD,
      lines: [
        {
          productId: 1,
          variantId: "2",
          optionIds: [542, 9, 30, 140, 133, 540],
          quantity: 250,
          printFileId: "printFileId" in overrides ? overrides.printFileId : 42,
          uploadToken:
            "uploadToken" in overrides ? overrides.uploadToken : null,
          notes: overrides.notes ?? null,
        },
      ],
    };
  }

  it("accepts the customer's own prior artwork without an upload token", async () => {
    const { payload, calls } = makePayload({
      printFile: { id: 42, claimToken: null },
      printFileOrders: [{ client: 42, printFileId: 42 }],
    });
    mocks.getPayload.mockResolvedValue(payload);

    const result = await placeOrder(payloadWithPrintFile({}));

    expect(result).toMatchObject({ ok: true, orderId: 999 });
    const orderCreate = calls.create.find((c) => c.collection === "orders");
    const items = orderCreate?.data.items as Record<string, unknown>[];
    expect(items[0]).toMatchObject({ printFile: 42 });
    expect(calls.find).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          collection: "orders",
          where: {
            client: { equals: 42 },
            "items.printFile": { equals: 42 },
          },
        }),
      ])
    );
  });

  it("rejects another customer's print-file without a token", async () => {
    const { payload, calls } = makePayload({
      printFile: { id: 42, claimToken: hashClaimToken(token) },
      printFileOrders: [{ client: 99, printFileId: 42 }],
    });
    mocks.getPayload.mockResolvedValue(payload);

    const result = await placeOrder(payloadWithPrintFile({}));

    expect(result).toEqual({
      ok: false,
      error:
        "An attached artwork file could not be verified — please re-upload it.",
    });
    expect(calls.create.find((c) => c.collection === "orders")).toBeUndefined();
  });

  it("still rejects an unowned/dangling existing print-file without a token", async () => {
    const { payload, calls } = makePayload({
      printFile: { id: 42, claimToken: hashClaimToken(token) },
      printFileOrders: [],
    });
    mocks.getPayload.mockResolvedValue(payload);

    const result = await placeOrder(payloadWithPrintFile({}));

    expect(result.ok).toBe(false);
    expect(calls.create.find((c) => c.collection === "orders")).toBeUndefined();
  });
});

describe("placeOrder (artwork gate and oversized-email exception)", () => {
  function line(overrides: Record<string, unknown> = {}) {
    return {
      productId: 1,
      variantId: "2",
      optionIds: [542, 9, 30, 140, 133, 540],
      quantity: 250,
      ...overrides,
    };
  }

  it("rejects a line with no artwork, design service, or email marker", async () => {
    const { payload, calls } = makePayload();
    mocks.getPayload.mockResolvedValue(payload);

    const result = await placeOrder({
      ...VALID_PAYLOAD,
      lines: [line({ artworkEmailRequired: false })],
    });

    expect(result.ok).toBe(false);
    expect(result).toMatchObject({
      error: expect.stringContaining("Artwork is required"),
    });
    expect(calls.create.find((c) => c.collection === "orders")).toBeUndefined();
  });

  it("accepts a line with Design it for me and no file", async () => {
    const { payload, calls } = makePayload();
    mocks.getPayload.mockResolvedValue(payload);

    const result = await placeOrder({
      ...VALID_PAYLOAD,
      lines: [line({ designService: true })],
    });

    expect(result).toMatchObject({ ok: true });
    const orderCreate = calls.create.find((c) => c.collection === "orders");
    const items = orderCreate?.data.items as Record<string, unknown>[];
    expect(items[0]).toMatchObject({ printFile: null, designFee: 25 });
  });

  it("accepts the oversized-email marker and persists operator-visible notes/options", async () => {
    const { payload, calls } = makePayload();
    mocks.getPayload.mockResolvedValue(payload);

    const result = await placeOrder({
      ...VALID_PAYLOAD,
      lines: [
        line({
          artworkEmailRequired: true,
          notes: "Please call before printing.",
        }),
      ],
    });

    expect(result).toMatchObject({ ok: true });
    const orderCreate = calls.create.find((c) => c.collection === "orders");
    expect(orderCreate?.data.notes).toContain("Please call before printing.");
    expect(orderCreate?.data.notes).toContain(
      "artwork to be emailed — file exceeded 64 MB upload limit"
    );
    const items = orderCreate?.data.items as Record<string, unknown>[];
    expect(items[0].options).toMatchObject({ artworkEmailRequired: true });
    expect(items[0].printFile).toBeNull();
  });
});

describe("placeOrder (email verification gate)", () => {
  it("refuses an unverified customer before touching the orders collection", async () => {
    const { payload, calls } = makePayload();
    mocks.getPayload.mockResolvedValue(payload);
    mocks.getCurrentCustomer.mockResolvedValue({
      ...SIGNED_IN_CUSTOMER,
      emailVerified: false,
    });

    const result = await placeOrder(VALID_PAYLOAD);

    expect(result).toMatchObject({
      ok: false,
      code: "email_unverified",
    });
    if (!result.ok) {
      expect(result.error).toMatch(/verify your email/i);
      expect(result.error).toMatch(/resend/i);
    }
    expect(calls.create.find((c) => c.collection === "orders")).toBeUndefined();
    expect(calls.update).toEqual([]);
  });

  it("lets a verified customer place the order", async () => {
    const { payload, calls } = makePayload();
    mocks.getPayload.mockResolvedValue(payload);
    mocks.getCurrentCustomer.mockResolvedValue({
      ...SIGNED_IN_CUSTOMER,
      emailVerified: true,
    });

    const result = await placeOrder(VALID_PAYLOAD);

    expect(result).toMatchObject({ ok: true, orderNumber: "GEM-1530" });
    expect(calls.create.find((c) => c.collection === "orders")).toBeDefined();
  });

  it("treats a missing emailVerified flag (pre-backfill legacy row) as unverified", async () => {
    const { payload, calls } = makePayload();
    mocks.getPayload.mockResolvedValue(payload);
    // A legacy row would normally be backfilled to `emailVerified: true` by the
    // migration; if it were ever missing, the gate must still block rather than
    // silently allow, but backfilled rows (`true`) pass above.
    mocks.getCurrentCustomer.mockResolvedValue({
      ...SIGNED_IN_CUSTOMER,
      emailVerified: undefined,
    });

    const result = await placeOrder(VALID_PAYLOAD);

    expect(result).toMatchObject({ ok: false, code: "email_unverified" });
    expect(calls.create.find((c) => c.collection === "orders")).toBeUndefined();
  });
});
