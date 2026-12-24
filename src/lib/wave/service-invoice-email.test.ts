// @vitest-environment node
import type { Order } from "@/payload-types";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  sendInvoiceReady: vi.fn(),
  business: vi.fn(),
  invoiceSend: vi.fn(),
}));

vi.mock("@/lib/emails", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/emails")>();
  return { ...actual, sendInvoiceReady: mocks.sendInvoiceReady };
});

vi.mock("./queries", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./queries")>();
  return {
    ...actual,
    business: mocks.business,
    invoiceSend: mocks.invoiceSend,
  };
});

import { type WaveSettingsShape, finalizeInvoice } from "./service";

const settings = (sendEmail?: boolean): WaveSettingsShape => ({
  businessId: "business-1",
  hstSalesTaxId: "hst-1",
  productId: "product-1",
  paymentAccountId: "account-1",
  sendEmail,
});

const ORDER = {
  id: 1530,
  orderNumber: "GEM-1530",
  channel: "site",
  client: 42,
  jobStatus: "paid",
  invoiceStatus: "none",
  paymentStatus: "unpaid",
  items: [],
  totals: { subtotal: 100, shipping: 20, tax: 15.6, total: 135.6 },
  createdAt: "2026-12-22T15:00:00.000Z",
  updatedAt: "2026-12-22T15:00:00.000Z",
} as Order;

const CREATED = {
  invoiceId: "wave-invoice-1",
  storedNumber: "GEM-Invoice-0531",
  viewUrl: "https://wave.example/view/bearer-view-secret",
  pdfUrl: "https://wave.example/pdf/GEM-Invoice-0531.pdf?token=abc",
  status: "UNSENT" as const,
};

function fakePayload() {
  const update = vi.fn(
    async (args: { data: Record<string, unknown> }) =>
      ({ ...ORDER, ...args.data }) as unknown as Order
  );
  return {
    update,
    payload: { update } as never,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.sendInvoiceReady.mockResolvedValue({ status: "sent" });
});

describe("finalizeInvoice invoice-ready trigger", () => {
  it("stores the Wave fields then sends invoice-ready once when Wave did not email", async () => {
    const { payload, update } = fakePayload();

    const result = await finalizeInvoice(
      payload,
      ORDER.id,
      ORDER,
      settings(false),
      "business-1",
      "amina@harbourline.example",
      CREATED
    );

    expect(result.emailed).toBe(false);
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: "orders",
        data: expect.objectContaining({
          waveInvoiceId: "wave-invoice-1",
          waveInvoiceNumber: "GEM-Invoice-0531",
          wavePdfUrl: CREATED.pdfUrl,
        }),
      })
    );
    expect(mocks.sendInvoiceReady).toHaveBeenCalledTimes(1);
    expect(mocks.sendInvoiceReady).toHaveBeenCalledWith(
      payload,
      expect.objectContaining({
        id: 1530,
        waveInvoiceId: "wave-invoice-1",
        waveInvoiceNumber: "GEM-Invoice-0531",
      })
    );
  });

  it("skips invoice-ready when Wave itself emailed the invoice", async () => {
    const { payload } = fakePayload();
    mocks.business.mockResolvedValue({
      skipped: false,
      ok: true,
      data: { business: { id: "business-1", emailSendEnabled: true } },
    });
    mocks.invoiceSend.mockResolvedValue({
      skipped: false,
      ok: true,
      data: { invoiceSend: { didSucceed: true } },
    });

    const result = await finalizeInvoice(
      payload,
      ORDER.id,
      ORDER,
      settings(true),
      "business-1",
      "amina@harbourline.example",
      CREATED
    );

    expect(result.emailed).toBe(true);
    expect(mocks.sendInvoiceReady).not.toHaveBeenCalled();
  });

  it("never fails invoicing when the invoice-ready notifier rejects", async () => {
    const { payload, update } = fakePayload();
    mocks.sendInvoiceReady.mockRejectedValueOnce(new Error("email down"));

    const result = await finalizeInvoice(
      payload,
      ORDER.id,
      ORDER,
      settings(false),
      "business-1",
      "amina@harbourline.example",
      CREATED
    );

    expect(result).toMatchObject({
      emailed: false,
      paymentRecorded: false,
    });
    expect(update).toHaveBeenCalledTimes(1);
    expect(mocks.sendInvoiceReady).toHaveBeenCalledTimes(1);
  });
});
