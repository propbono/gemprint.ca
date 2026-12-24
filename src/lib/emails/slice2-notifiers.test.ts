// @vitest-environment node
import type { Client, Order } from "@/payload-types";
import type { Payload } from "payload";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  sendEmail: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  findByID: vi.fn(),
  count: vi.fn(),
  loggerInfo: vi.fn(),
  loggerWarn: vi.fn(),
}));

vi.mock("./resend-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./resend-client")>();
  return { ...actual, sendEmail: mocks.sendEmail };
});

import {
  sendInvoiceReady,
  sendOrderCancelled,
  sendOrderShipped,
} from "./index";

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
    client: CLIENT,
    jobStatus: "paid",
    invoiceStatus: "SENT",
    paymentStatus: "unpaid",
    paymentProvider: "interac",
    waveInvoiceNumber: "GEM-Invoice-0531",
    waveInvoiceUrl: "https://wave.example/view/bearer-view-secret",
    wavePdfUrl: "https://wave.example/pdf/GEM-Invoice-0531.pdf?token=abc",
    waveInvoicedAt: "2026-12-23T15:00:00.000Z",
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
    trackingCarrier: "Canada Post",
    trackingNumber: "1234 5678 9012 3456",
    trackingUrl: "https://tracking.example/1234",
    paidAt: "2026-12-22T18:30:00.000Z",
    createdAt: "2026-12-22T15:00:00.000Z",
    updatedAt: "2026-12-29T15:00:00.000Z",
    ...overrides,
  } as Order;
}

function fakePayload(order: Order, loginCount = 1) {
  mocks.findByID.mockImplementation(async (options: { collection: string }) => {
    if (options.collection === "orders") return order;
    if (options.collection === "clients") return CLIENT;
    return null;
  });
  mocks.count.mockResolvedValue({ totalDocs: loginCount });
  mocks.create.mockResolvedValue({ id: 77 });
  mocks.update.mockResolvedValue({ id: 77 });
  return {
    findByID: mocks.findByID,
    count: mocks.count,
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

describe("sendInvoiceReady", () => {
  it("claims order:<id>:invoice-ready and sends the unpaid variant", async () => {
    const order = makeOrder({ paymentStatus: "unpaid" });
    const payload = fakePayload(order);
    mocks.sendEmail.mockResolvedValue({ ok: true, providerId: "msg_1" });

    const outcome = await sendInvoiceReady(payload, order);

    expect(outcome).toEqual({ status: "sent", providerId: "msg_1" });
    expect(mocks.create.mock.calls[0][0].data).toMatchObject({
      key: "order:1530:invoice-ready",
      type: "invoice-ready",
    });
    const sent = mocks.sendEmail.mock.calls[0][0] as {
      html: string;
      text: string;
    };
    expect(sent.html).toContain("How to pay");
    expect(sent.html).toContain("GEM-Invoice-0531");
    expect(sent.html).not.toContain("bearer-view-secret");
  });

  it("sends the paid variant for an already-paid order (paid-first)", async () => {
    const order = makeOrder({
      paymentStatus: "paid",
      paidAt: "2026-12-20T15:00:00.000Z",
    });
    const payload = fakePayload(order);
    mocks.sendEmail.mockResolvedValue({ ok: true, providerId: "msg_2" });

    await sendInvoiceReady(payload, order);
    const sent = mocks.sendEmail.mock.calls[0][0] as {
      html: string;
      text: string;
      subject: string;
    };
    expect(sent.html).toContain("PAID");
    expect(sent.html).not.toContain("How to pay");
    expect(sent.subject).toContain("paid");
  });

  it("skips a duplicate claim without sending", async () => {
    const order = makeOrder();
    const payload = fakePayload(order);
    mocks.create.mockRejectedValueOnce(
      new Error("duplicate key value violates unique constraint")
    );

    const outcome = await sendInvoiceReady(payload, order);
    expect(outcome).toEqual({ status: "duplicate" });
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it("never throws when the email-log insert fails", async () => {
    const order = makeOrder();
    const payload = fakePayload(order);
    mocks.create.mockRejectedValueOnce(new Error("db down"));

    await expect(sendInvoiceReady(payload, order)).resolves.toEqual({
      status: "failed",
      error: "db down",
    });
  });
});

describe("sendOrderShipped / sendOrderCancelled", () => {
  it("claims shipped-tracking and sends the tracking email", async () => {
    const order = makeOrder({ jobStatus: "shipped" });
    const payload = fakePayload(order);
    mocks.sendEmail.mockResolvedValue({ ok: true, providerId: "msg_3" });

    const outcome = await sendOrderShipped(payload, order);
    expect(outcome).toEqual({ status: "sent", providerId: "msg_3" });
    expect(mocks.create.mock.calls[0][0].data).toMatchObject({
      key: "order:1530:shipped-tracking",
      type: "shipped-tracking",
    });
    const sent = mocks.sendEmail.mock.calls[0][0] as {
      html: string;
      subject: string;
    };
    expect(sent.subject).toContain("GEM-1530 has shipped");
    expect(sent.html).toContain("1234 5678 9012 3456");
    expect(sent.html).toContain("Track shipment");
  });

  it("claims order-cancelled and sends the paid refund variant", async () => {
    const order = makeOrder({
      jobStatus: "cancelled",
      paymentStatus: "paid",
    });
    const payload = fakePayload(order);
    mocks.sendEmail.mockResolvedValue({ ok: true, providerId: "msg_4" });

    const outcome = await sendOrderCancelled(payload, order);
    expect(outcome).toEqual({ status: "sent", providerId: "msg_4" });
    expect(mocks.create.mock.calls[0][0].data).toMatchObject({
      key: "order:1530:order-cancelled",
      type: "order-cancelled",
    });
    const sent = mocks.sendEmail.mock.calls[0][0] as { html: string };
    expect(sent.html).toContain("full refund within 5\u201310 business days");
  });

  it("skips a duplicate claim for shipped/cancelled without sending", async () => {
    const order = makeOrder();
    const payload = fakePayload(order);
    mocks.create.mockRejectedValue(
      new Error("duplicate key value violates unique constraint")
    );

    await expect(sendOrderShipped(payload, order)).resolves.toEqual({
      status: "duplicate",
    });
    await expect(sendOrderCancelled(payload, order)).resolves.toEqual({
      status: "duplicate",
    });
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it("never throws even if the sendEmail mock rejects", async () => {
    const order = makeOrder();
    const payload = fakePayload(order);
    mocks.sendEmail.mockRejectedValueOnce(new Error("socket hang up"));

    const outcome = await sendOrderShipped(payload, order);
    expect(outcome.status).toBe("failed");
  });
});
