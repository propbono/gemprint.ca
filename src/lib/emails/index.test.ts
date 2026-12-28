// @vitest-environment node
import type { Client, Order } from "@/payload-types";
import type { Payload } from "payload";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  sendEmail: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  findByID: vi.fn(),
  find: vi.fn(),
  count: vi.fn(),
  loggerInfo: vi.fn(),
  loggerWarn: vi.fn(),
}));

vi.mock("./resend-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./resend-client")>();
  return { ...actual, sendEmail: mocks.sendEmail };
});

import {
  paymentMethodLabelForProvider,
  sendOrderConfirmation,
  sendOrderShipped,
  sendPaymentReceipt,
} from "./index";
import { EmailLogWriteError } from "./email-log";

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
    channel: "site",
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
  order: Order;
  client?: Client | null;
  loginCount?: number;
}) {
  mocks.findByID.mockImplementation(async (options: { collection: string }) => {
    if (options.collection === "orders") return args.order;
    if (options.collection === "clients") {
      return args.client === undefined ? CLIENT : args.client;
    }
    return null;
  });
  mocks.count.mockResolvedValue({ totalDocs: args.loginCount ?? 1 });
  mocks.create.mockResolvedValue({ id: 77 });
  mocks.update.mockResolvedValue({ id: 77 });
  mocks.find.mockResolvedValue({ docs: [] });

  const payload = {
    findByID: mocks.findByID,
    find: mocks.find,
    count: mocks.count,
    create: mocks.create,
    update: mocks.update,
    logger: { info: mocks.loggerInfo, warn: mocks.loggerWarn },
  } as unknown as Payload;
  return payload;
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

describe("sendOrderConfirmation", () => {
  it("claims the log row, sends once and records the provider id", async () => {
    const payload = fakePayload({ order: makeOrder() });
    mocks.sendEmail.mockResolvedValue({ ok: true, providerId: "msg_1" });

    const outcome = await sendOrderConfirmation(payload, makeOrder());

    expect(outcome).toEqual({ status: "sent", providerId: "msg_1" });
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
    expect(mocks.sendEmail).toHaveBeenCalledTimes(1);
    expect(mocks.sendEmail.mock.calls[0][0]).toMatchObject({
      to: "amina@harbourline.example",
      subject: expect.stringContaining("GEM-1530"),
      html: expect.stringContaining(
        "https://gemprint.ca/images/gemprint-logo-email.png"
      ),
      text: expect.stringContaining("$135.60"),
    });
    expect(mocks.update).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: "email-log",
        id: 77,
        data: expect.objectContaining({
          status: "sent",
          providerId: "msg_1",
        }),
      })
    );
    expect(mocks.loggerWarn).not.toHaveBeenCalled();
  });

  it("redirects delivery to ORDER_EMAIL_REDIRECT_TO but keeps the customer as recipient", async () => {
    process.env.ORDER_EMAIL_REDIRECT_TO = "delivered@resend.dev";
    const payload = fakePayload({ order: makeOrder() });
    mocks.sendEmail.mockResolvedValue({ ok: true, providerId: "msg_2" });

    const outcome = await sendOrderConfirmation(payload, makeOrder());

    expect(outcome).toEqual({ status: "sent", providerId: "msg_2" });
    // The email-log row records the intended customer…
    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          recipient: "amina@harbourline.example",
        }),
      })
    );
    // …but the actual send goes to the redirect target.
    expect(mocks.sendEmail).toHaveBeenCalledTimes(1);
    expect(mocks.sendEmail.mock.calls[0][0]).toMatchObject({
      to: "delivered@resend.dev",
    });
    expect(mocks.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: "sent", providerId: "msg_2" }),
      })
    );
  });

  it("skips sending when the key is already claimed (duplicate)", async () => {
    const payload = fakePayload({ order: makeOrder() });
    mocks.create.mockRejectedValueOnce(
      new Error("duplicate key value violates unique constraint")
    );

    const outcome = await sendOrderConfirmation(payload, makeOrder());
    expect(outcome).toEqual({ status: "duplicate" });
    expect(mocks.sendEmail).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("records a failed row (sanitized) when the send fails, never throws", async () => {
    const payload = fakePayload({ order: makeOrder() });
    mocks.sendEmail.mockResolvedValue({
      ok: false,
      error: "provider rejected https://wave.example/pdf?token=secret",
    });

    const outcome = await sendOrderConfirmation(payload, makeOrder());
    expect(outcome.status).toBe("failed");
    const updateData = mocks.update.mock.calls[0][0].data as {
      status: string;
      error: string;
    };
    expect(updateData.status).toBe("failed");
    expect(updateData.error).not.toContain("wave.example");
    expect(updateData.error).not.toContain("secret");
  });

  it("records a failed row and never throws when sendEmail itself rejects", async () => {
    const payload = fakePayload({ order: makeOrder() });
    mocks.sendEmail.mockRejectedValueOnce(new Error("socket hang up"));

    const outcome = await sendOrderConfirmation(payload, makeOrder());
    expect(outcome).toEqual({ status: "failed", error: "socket hang up" });
    expect(mocks.update.mock.calls[0][0].data).toMatchObject({
      status: "failed",
      error: "socket hang up",
    });
  });

  it("records a skipped row without sending when there is no valid recipient", async () => {
    const payload = fakePayload({
      order: makeOrder(),
      client: {
        id: 42,
        name: "No Email Co",
        email: null,
        contacts: [],
      } as unknown as Client,
    });

    const outcome = await sendOrderConfirmation(payload, makeOrder());
    expect(outcome).toEqual({
      status: "skipped",
      reason: "no valid recipient email on file",
    });
    expect(mocks.sendEmail).not.toHaveBeenCalled();
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(mocks.update.mock.calls[0][0].data).toMatchObject({
      status: "skipped",
      error: "no valid recipient email on file",
    });
  });

  it("records a skipped row when ORDER_EMAILS_ENABLED is off", async () => {
    process.env.ORDER_EMAILS_ENABLED = "false";
    const payload = fakePayload({ order: makeOrder() });

    const outcome = await sendOrderConfirmation(payload, makeOrder());
    expect(outcome).toEqual({
      status: "skipped",
      reason: "ORDER_EMAILS_ENABLED is off",
    });
    expect(mocks.sendEmail).not.toHaveBeenCalled();
    expect(mocks.update.mock.calls[0][0].data).toMatchObject({
      status: "skipped",
    });
  });

  it("respects the skip escape hatch without claiming a row", async () => {
    const payload = fakePayload({ order: makeOrder() });
    const outcome = await sendOrderConfirmation(payload, makeOrder(), {
      skip: true,
    });
    expect(outcome).toEqual({ status: "skipped", reason: "skipOrderEmails" });
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it("records skipped when the sender reports a missing Resend key", async () => {
    const payload = fakePayload({ order: makeOrder() });
    mocks.sendEmail.mockResolvedValue({
      ok: false,
      skipped: true,
      error: "RESEND_API_KEY not set",
    });

    const outcome = await sendOrderConfirmation(payload, makeOrder());
    expect(outcome).toEqual({
      status: "skipped",
      reason: "RESEND_API_KEY not set",
    });
    expect(mocks.update.mock.calls[0][0].data).toMatchObject({
      status: "skipped",
      error: "RESEND_API_KEY not set",
    });
  });

  it("never throws when the email-log insert fails", async () => {
    const payload = fakePayload({ order: makeOrder() });
    mocks.create.mockRejectedValueOnce(new Error("db down"));

    await expect(sendOrderConfirmation(payload, makeOrder())).resolves.toEqual({
      status: "failed",
      error: "db down",
    });
  });
});

describe("sendPaymentReceipt", () => {
  const paidOrder = () =>
    makeOrder({
      paymentStatus: "paid",
      paidAt: "2026-12-22T18:30:00.000Z",
      paymentProvider: "interac",
      paymentReference: "GEM-1530",
      paymentGross: 135.6,
    } as Partial<Order>);

  it("sends the receipt with the provider-derived method label", async () => {
    const payload = fakePayload({ order: paidOrder() });
    mocks.sendEmail.mockResolvedValue({ ok: true, providerId: "msg_9" });

    const outcome = await sendPaymentReceipt(payload, paidOrder(), {
      methodLabel: paymentMethodLabelForProvider("interac"),
    });

    expect(outcome).toEqual({ status: "sent", providerId: "msg_9" });
    expect(mocks.create.mock.calls[0][0].data).toMatchObject({
      key: "order:1530:payment-receipt",
      type: "payment-receipt",
    });
    const sent = mocks.sendEmail.mock.calls[0][0] as {
      html: string;
      text: string;
    };
    expect(sent.html).toContain("Interac e-Transfer");
    expect(sent.html).toContain("$135.60");
    // No Wave PDF yet -> account link, since the client has a login.
    expect(sent.html).toContain("https://gemprint.ca/account/orders/GEM-1530");
    expect(sent.html).not.toContain("Download invoice (PDF)");
  });

  it("skips sending and warns when the order has no real payment amount", async () => {
    const amountless = makeOrder({
      paymentStatus: "paid",
      paidAt: "2026-12-22T18:30:00.000Z",
      paymentProvider: "interac",
      paymentReference: "GEM-1530",
      paymentGross: null,
      totals: { subtotal: 0, shipping: 0, tax: 0, total: 0 },
    } as Partial<Order>);
    const payload = fakePayload({ order: amountless });

    const outcome = await sendPaymentReceipt(payload, amountless);

    expect(outcome).toEqual({
      status: "skipped",
      reason: "order has no positive payment amount; payment receipt not sent",
    });
    expect(mocks.sendEmail).not.toHaveBeenCalled();
    expect(mocks.loggerWarn).toHaveBeenCalledWith(
      expect.stringContaining("skipped payment-receipt for order 1530")
    );
  });

  it("is a duplicate no-op on a second call for the same order", async () => {
    const payload = fakePayload({ order: paidOrder() });
    mocks.create.mockRejectedValueOnce(
      new Error("duplicate key value violates unique constraint")
    );

    const outcome = await sendPaymentReceipt(payload, paidOrder());
    expect(outcome).toEqual({ status: "duplicate" });
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });
});

describe("sendOrderShipped transaction forwarding", () => {
  /**
   * The afterChange hook runs inside the order update's transaction, which
   * holds a row lock on the order. Every local-API call the notifier makes
   * (order/client reads and the `email-log` claim/update writes) must carry
   * the caller's `req` so it joins that transaction instead of opening a second
   * connection whose FK check on the locked order row would deadlock.
   */
  it("joins the caller's transaction for every local API call", async () => {
    process.env.ORDER_EMAILS_ENABLED = "false";
    const payload = fakePayload({ order: makeOrder({ jobStatus: "shipped" }) });
    const req = { transactionID: "tx-1" } as never;

    const outcome = await sendOrderShipped(
      payload,
      makeOrder({ jobStatus: "shipped" }),
      { req }
    );

    expect(outcome).toEqual({
      status: "skipped",
      reason: "ORDER_EMAILS_ENABLED is off",
    });
    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({ req, collection: "email-log" })
    );
    expect(mocks.find).toHaveBeenCalledWith(
      expect.objectContaining({ req, collection: "email-log" })
    );
    expect(mocks.update).toHaveBeenCalledWith(
      expect.objectContaining({ req, collection: "email-log" })
    );
    expect(mocks.count).toHaveBeenCalledWith(expect.objectContaining({ req }));
    for (const call of mocks.findByID.mock.calls) {
      expect(call[0]).toEqual(expect.objectContaining({ req }));
    }
    expect(mocks.findByID).toHaveBeenCalled();
  });

  it("omits req when the notifier runs outside a transaction", async () => {
    process.env.ORDER_EMAILS_ENABLED = "false";
    const payload = fakePayload({ order: makeOrder({ jobStatus: "shipped" }) });

    await sendOrderShipped(payload, makeOrder({ jobStatus: "shipped" }));

    expect(mocks.create.mock.calls[0][0]).not.toHaveProperty("req");
    expect(mocks.update.mock.calls[0][0]).not.toHaveProperty("req");
  });

  it("treats an existing claim in the transaction as a duplicate without inserting", async () => {
    const payload = fakePayload({ order: makeOrder({ jobStatus: "shipped" }) });
    mocks.find.mockResolvedValueOnce({ docs: [{ id: 77 }] } as never);
    const req = { transactionID: "tx-1" } as never;

    const outcome = await sendOrderShipped(
      payload,
      makeOrder({ jobStatus: "shipped" }),
      { req }
    );

    expect(outcome).toEqual({ status: "duplicate" });
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it("propagates an email-log write failure that rolled back the caller's transaction", async () => {
    process.env.ORDER_EMAILS_ENABLED = "false";
    const payload = fakePayload({ order: makeOrder({ jobStatus: "shipped" }) });
    mocks.create.mockRejectedValueOnce(new Error("db down"));
    const req = { transactionID: "tx-1" } as never;

    await expect(
      sendOrderShipped(payload, makeOrder({ jobStatus: "shipped" }), { req })
    ).rejects.toBeInstanceOf(EmailLogWriteError);
  });
});
