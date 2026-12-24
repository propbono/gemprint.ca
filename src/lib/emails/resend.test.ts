// @vitest-environment node
import type { Client, Order } from "@/payload-types";
import type { Payload } from "payload";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  sendEmail: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  find: vi.fn(),
  findByID: vi.fn(),
  count: vi.fn(),
  loggerInfo: vi.fn(),
  loggerWarn: vi.fn(),
}));

vi.mock("./resend-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./resend-client")>();
  return { ...actual, sendEmail: mocks.sendEmail };
});

import { isEmailType, resendOrderEmail } from "./index";

const originalEnv = { ...process.env };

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
    items: [
      {
        product: { id: 1, name: "Business Cards" },
        quantity: 500,
        options: { optionIds: [1], labels: ["Silk"] },
        unitPrice: 0.2,
        lineTotal: 100,
        designFee: 0,
        priceSource: "catalog",
        printFile: null,
      },
    ],
    totals: { subtotal: 100, shipping: 20, tax: 15.6, total: 135.6 },
    createdAt: "2026-12-22T15:00:00.000Z",
    updatedAt: "2026-12-22T15:00:00.000Z",
    ...overrides,
  } as Order;
}

function fakePayload(args: {
  order?: Order | null;
  client?: Client | null;
  logRow?: { id: number; attempts?: number } | null;
  loginCount?: number;
}) {
  const order = args.order === undefined ? makeOrder() : args.order;
  const client = args.client === undefined ? CLIENT : args.client;
  mocks.findByID.mockImplementation(
    async (options: { collection: string; id?: unknown }) => {
      if (options.collection === "orders") return order;
      if (options.collection === "clients") return client;
      return null;
    }
  );
  mocks.count.mockResolvedValue({ totalDocs: args.loginCount ?? 1 });
  mocks.find.mockImplementation(async (options: { collection: string }) => {
    if (options.collection === "email-log") {
      return { docs: args.logRow ? [args.logRow] : [] };
    }
    return { docs: [] };
  });
  mocks.create.mockResolvedValue({ id: 77 });
  mocks.update.mockImplementation(async (options: { id: number | string }) => ({
    id: options.id,
  }));

  return {
    findByID: mocks.findByID,
    count: mocks.count,
    find: mocks.find,
    create: mocks.create,
    update: mocks.update,
    logger: { info: mocks.loggerInfo, warn: mocks.loggerWarn },
  } as unknown as Payload;
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env = {
    ...originalEnv,
    RESEND_API_KEY: "re_test_key_123456",
    ORDER_EMAILS_ENABLED: "",
    PAYLOAD_SERVER_URL: "https://gemprint.ca",
  };
});

afterEach(() => {
  process.env = { ...originalEnv };
});

describe("isEmailType", () => {
  it("accepts the five order email types and rejects anything else", () => {
    for (const type of [
      "order-confirmation",
      "payment-receipt",
      "invoice-ready",
      "shipped-tracking",
      "order-cancelled",
    ]) {
      expect(isEmailType(type)).toBe(true);
    }
    expect(isEmailType("refund-receipt")).toBe(false);
    expect(isEmailType(null)).toBe(false);
    expect(isEmailType(42)).toBe(false);
  });
});

describe("resendOrderEmail", () => {
  it("reuses the existing log row (same key), increments attempts and sends", async () => {
    mocks.sendEmail.mockResolvedValue({ ok: true, providerId: "msg_2" });
    const payload = fakePayload({ logRow: { id: 55, attempts: 1 } });

    const result = await resendOrderEmail(
      payload,
      "1530",
      "order-confirmation"
    );

    expect(result).toMatchObject({
      ok: true,
      providerId: "msg_2",
      message: "Order confirmation sent to amina@harbourline.example",
    });
    // Never creates a second row for the same key.
    expect(mocks.create).not.toHaveBeenCalled();
    // First update marks the existing row pending with attempts + 1.
    expect(mocks.update.mock.calls[0][0]).toMatchObject({
      collection: "email-log",
      id: 55,
      overrideAccess: true,
      data: {
        order: 1530,
        type: "order-confirmation",
        recipient: "amina@harbourline.example",
        status: "pending",
        attempts: 2,
      },
    });
    // Then records the successful send.
    expect(mocks.update.mock.calls[1][0]).toMatchObject({
      collection: "email-log",
      id: 55,
      data: expect.objectContaining({
        status: "sent",
        providerId: "msg_2",
      }),
    });
    expect(mocks.sendEmail).toHaveBeenCalledTimes(1);
    expect(mocks.sendEmail.mock.calls[0][0]).toMatchObject({
      to: "amina@harbourline.example",
      subject: expect.stringContaining("GEM-1530"),
    });
  });

  it("creates a log row with attempts = 1 when none exists (manual order confirmation)", async () => {
    mocks.sendEmail.mockResolvedValue({ ok: true, providerId: "msg_3" });
    const payload = fakePayload({ logRow: null });

    const result = await resendOrderEmail(
      payload,
      "1530",
      "order-confirmation"
    );

    expect(result.ok).toBe(true);
    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: "email-log",
        overrideAccess: true,
        data: expect.objectContaining({
          key: "order:1530:order-confirmation",
          type: "order-confirmation",
          recipient: "amina@harbourline.example",
          status: "pending",
          attempts: 1,
        }),
      })
    );
    expect(mocks.update.mock.calls[0][0]).toMatchObject({
      id: 77,
      data: expect.objectContaining({ status: "sent", providerId: "msg_3" }),
    });
  });

  it("handles a create race (unique violation) by updating the row", async () => {
    mocks.sendEmail.mockResolvedValue({ ok: true, providerId: "msg_4" });
    const payload = fakePayload({ logRow: null });
    mocks.create.mockRejectedValueOnce(
      new Error("duplicate key value violates unique constraint")
    );
    mocks.find
      .mockImplementationOnce(async () => ({ docs: [] }))
      .mockImplementationOnce(async () => ({
        docs: [{ id: 66, attempts: 3 }],
      }));

    const result = await resendOrderEmail(
      payload,
      "1530",
      "order-confirmation"
    );

    expect(result.ok).toBe(true);
    expect(mocks.update.mock.calls[0][0]).toMatchObject({
      id: 66,
      data: expect.objectContaining({ attempts: 4, status: "pending" }),
    });
  });

  it("re-sends an order email that was already claimed automatically (bypasses at-most-once)", async () => {
    mocks.sendEmail.mockResolvedValue({ ok: true, providerId: "msg_5" });
    const payload = fakePayload({ logRow: { id: 55, attempts: 1 } });

    const result = await resendOrderEmail(payload, "1530", "payment-receipt");

    expect(result.ok).toBe(true);
    expect(mocks.sendEmail).toHaveBeenCalledTimes(1);
    expect(mocks.update.mock.calls[0][0].data).toMatchObject({
      attempts: 2,
      status: "pending",
    });
  });

  it("builds the email from the order's current state (receipt with current PDF link)", async () => {
    mocks.sendEmail.mockResolvedValue({ ok: true, providerId: "msg_6" });
    const payload = fakePayload({
      order: makeOrder({
        paymentStatus: "paid",
        paidAt: "2026-12-22T18:30:00.000Z",
        paymentProvider: "interac",
        paymentGross: 135.6,
        waveInvoiceNumber: "GEM-Invoice-0531",
        waveInvoiceUrl: "https://wave.example/view/bearer-secret",
        wavePdfUrl: "https://wave.example/pdf/inv.pdf?token=abc",
      } as Partial<Order>),
      logRow: { id: 55, attempts: 1 },
    });

    const result = await resendOrderEmail(payload, "1530", "payment-receipt");

    expect(result.ok).toBe(true);
    const sent = mocks.sendEmail.mock.calls[0][0] as {
      html: string;
      text: string;
    };
    expect(sent.html).toContain("Interac e-Transfer");
    expect(sent.html).toContain("Download invoice (PDF)");
    expect(sent.html).not.toContain("bearer-secret");
  });

  it("records a failed attempt and returns a clear sanitized error", async () => {
    mocks.sendEmail.mockResolvedValue({
      ok: false,
      error: "provider rejected https://wave.example/pdf?token=secret",
    });
    const payload = fakePayload({ logRow: { id: 55, attempts: 1 } });

    const result = await resendOrderEmail(
      payload,
      "1530",
      "order-confirmation"
    );

    expect(result).toMatchObject({ ok: false, code: "failed" });
    if (!result.ok) {
      expect(result.message).not.toContain("wave.example");
      expect(result.message).not.toContain("secret");
    }
    const finalUpdate = mocks.update.mock.calls.at(-1)?.[0] as {
      data: { status: string; error: string };
    };
    expect(finalUpdate.data.status).toBe("failed");
    expect(finalUpdate.data.error).not.toContain("secret");
  });

  it("returns no_recipient (400) without touching the log or sending when there is no valid address", async () => {
    const payload = fakePayload({
      client: {
        id: 42,
        name: "No Email Co",
        email: null,
        contacts: [],
      } as unknown as Client,
      logRow: { id: 55, attempts: 1 },
    });

    const result = await resendOrderEmail(
      payload,
      "1530",
      "order-confirmation"
    );

    expect(result).toEqual({
      ok: false,
      code: "no_recipient",
      message: "No email address on file for this client",
    });
    expect(mocks.sendEmail).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("returns disabled / not_configured without touching the log when the switch or key is off", async () => {
    const payload = fakePayload({ logRow: { id: 55, attempts: 1 } });

    process.env.ORDER_EMAILS_ENABLED = "false";
    const disabled = await resendOrderEmail(
      payload,
      "1530",
      "order-confirmation"
    );
    expect(disabled).toMatchObject({ ok: false, code: "disabled" });
    if (!disabled.ok) {
      expect(disabled.message).toContain("ORDER_EMAILS_ENABLED");
    }

    process.env.ORDER_EMAILS_ENABLED = "";
    process.env.RESEND_API_KEY = "";
    const noKey = await resendOrderEmail(payload, "1530", "order-confirmation");
    expect(noKey).toMatchObject({ ok: false, code: "not_configured" });
    if (!noKey.ok) expect(noKey.message).toContain("RESEND_API_KEY");

    expect(mocks.sendEmail).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("returns not_found when the order does not exist", async () => {
    const payload = fakePayload({ order: null });
    const result = await resendOrderEmail(
      payload,
      "9999",
      "order-confirmation"
    );
    expect(result).toEqual({
      ok: false,
      code: "not_found",
      message: "Order not found",
    });
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it("rejects an unknown type before touching the database", async () => {
    const payload = fakePayload({});
    const result = await resendOrderEmail(
      payload,
      "1530",
      "not-a-type" as never
    );
    expect(result).toMatchObject({ ok: false, code: "invalid_type" });
    expect(mocks.findByID).not.toHaveBeenCalled();
  });
});
