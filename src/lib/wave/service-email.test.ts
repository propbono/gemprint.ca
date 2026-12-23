// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  business: vi.fn(),
  invoiceSend: vi.fn(),
}));

vi.mock("./queries", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./queries")>();
  return {
    ...actual,
    business: mocks.business,
    invoiceSend: mocks.invoiceSend,
  };
});

import { type WaveSettingsShape, maybeSendInvoiceEmail } from "./service";

const settings = (sendEmail?: boolean | null): WaveSettingsShape => ({
  businessId: "business-1",
  hstSalesTaxId: "hst-1",
  productId: "product-1",
  paymentAccountId: "account-1",
  sendEmail,
});

describe("maybeSendInvoiceEmail", () => {
  beforeEach(() => {
    mocks.business.mockReset();
    mocks.invoiceSend.mockReset();
  });

  it("never calls Wave when sendEmail is unset/off (the default)", async () => {
    for (const value of [undefined, null, false]) {
      const result = await maybeSendInvoiceEmail(
        settings(value),
        "business-1",
        "customer@example.com",
        "invoice-1"
      );
      expect(result).toEqual({
        emailed: false,
        reason: "sendEmail is off in Wave Invoicing settings",
      });
    }
    expect(mocks.business).not.toHaveBeenCalled();
    expect(mocks.invoiceSend).not.toHaveBeenCalled();
  });

  it("skips gracefully when enabled but Wave email is disabled for the business", async () => {
    mocks.business.mockResolvedValue({
      skipped: false,
      ok: true,
      data: { business: { id: "business-1", emailSendEnabled: false } },
    });

    const result = await maybeSendInvoiceEmail(
      settings(true),
      "business-1",
      "customer@example.com",
      "invoice-1"
    );
    expect(result).toEqual({
      emailed: false,
      reason: "Wave email sending is disabled for the business",
    });
    expect(mocks.invoiceSend).not.toHaveBeenCalled();
  });

  it("sends only when sendEmail is on and Wave email is enabled", async () => {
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

    const result = await maybeSendInvoiceEmail(
      settings(true),
      "business-1",
      "customer@example.com",
      "invoice-1"
    );
    expect(result).toEqual({ emailed: true, reason: null });
    expect(mocks.invoiceSend).toHaveBeenCalledWith("business-1", {
      invoiceId: "invoice-1",
      to: ["customer@example.com"],
      attachPDF: true,
    });
  });

  it("reports a failed or skipped invoiceSend as not emailed", async () => {
    mocks.business.mockResolvedValue({
      skipped: false,
      ok: true,
      data: { business: { id: "business-1", emailSendEnabled: true } },
    });
    mocks.invoiceSend.mockResolvedValue({ skipped: true });
    await expect(
      maybeSendInvoiceEmail(
        settings(true),
        "business-1",
        "customer@example.com",
        "invoice-1"
      )
    ).resolves.toEqual({
      emailed: false,
      reason: "invoiceSend failed or was skipped",
    });

    mocks.invoiceSend.mockResolvedValue({
      skipped: false,
      ok: true,
      data: { invoiceSend: { didSucceed: false } },
    });
    await expect(
      maybeSendInvoiceEmail(
        settings(true),
        "business-1",
        "customer@example.com",
        "invoice-1"
      )
    ).resolves.toEqual({
      emailed: false,
      reason: "invoiceSend reported a failure",
    });
  });
});
