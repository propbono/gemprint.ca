import type { Order } from "@/payload-types";
import { describe, expect, it } from "vitest";
import {
  SWEEPABLE_INVOICE_STATUSES,
  TERMINAL_WAVE_INVOICE_STATUSES,
  type WavePaymentGuardShape,
  type WaveSettingsShape,
  hasRecordedWavePayment,
  isWaveSettingsComplete,
  orderInvoiceStatusForWaveStatus,
  shouldCreateWaveInvoice,
  shouldRecordWavePayment,
  toWaveAddress,
  toWaveOrderLike,
  waveInvoicingEnabledError,
  wavePaymentMethodForProvider,
} from "./service";

import type { WaveInvoiceStatus } from "./types";

describe("orderInvoiceStatusForWaveStatus", () => {
  const allWaveStatuses: WaveInvoiceStatus[] = [
    "DRAFT",
    "SAVED",
    "UNSENT",
    "SENT",
    "VIEWED",
    "PARTIAL",
    "PAID",
    "UNPAID",
    "OVERDUE",
    "OVERPAID",
  ];

  it("maps every Wave invoice status onto its order select value", () => {
    for (const status of allWaveStatuses) {
      expect(orderInvoiceStatusForWaveStatus(status)).toBe(status);
    }
  });

  it("returns null for unknown or missing statuses", () => {
    expect(orderInvoiceStatusForWaveStatus("BOGUS")).toBeNull();
    expect(orderInvoiceStatusForWaveStatus(null)).toBeNull();
    expect(orderInvoiceStatusForWaveStatus(undefined)).toBeNull();
    expect(orderInvoiceStatusForWaveStatus("")).toBeNull();
  });

  it("sweeps every non-terminal status and never the terminal ones", () => {
    for (const terminal of TERMINAL_WAVE_INVOICE_STATUSES) {
      expect(SWEEPABLE_INVOICE_STATUSES).not.toContain(terminal);
    }
    for (const status of allWaveStatuses) {
      if (TERMINAL_WAVE_INVOICE_STATUSES.includes(status as never)) continue;
      expect(SWEEPABLE_INVOICE_STATUSES).toContain(status);
    }
  });
});

describe("wavePaymentMethodForProvider", () => {
  it("maps interac to BANK_TRANSFER, stripe to CREDIT_CARD and paypal to PAYPAL", () => {
    expect(wavePaymentMethodForProvider("interac")).toBe("BANK_TRANSFER");
    expect(wavePaymentMethodForProvider("stripe")).toBe("CREDIT_CARD");
    expect(wavePaymentMethodForProvider("paypal")).toBe("PAYPAL");
  });

  it("falls back to OTHER for unknown or missing providers", () => {
    expect(wavePaymentMethodForProvider("unknown")).toBe("OTHER");
    expect(wavePaymentMethodForProvider(null)).toBe("OTHER");
    expect(wavePaymentMethodForProvider(undefined)).toBe("OTHER");
  });
});

describe("isWaveSettingsComplete", () => {
  const complete: WaveSettingsShape = {
    businessId: "b",
    hstSalesTaxId: "h",
    productId: "p",
    paymentAccountId: "a",
  };

  it("is complete only with all four ids", () => {
    expect(isWaveSettingsComplete(complete)).toBe(true);
    expect(isWaveSettingsComplete(null)).toBe(false);
    expect(isWaveSettingsComplete(undefined)).toBe(false);
    expect(isWaveSettingsComplete({ ...complete, businessId: "" })).toBe(false);
    expect(isWaveSettingsComplete({ ...complete, productId: null })).toBe(
      false
    );
  });
});

describe("waveInvoicingEnabledError", () => {
  const complete: WaveSettingsShape = {
    businessId: "b",
    hstSalesTaxId: "h",
    productId: "p",
    paymentAccountId: "a",
  };

  it("is null when enabled and fully configured", () => {
    expect(
      waveInvoicingEnabledError(complete, {
        WAVE_INVOICING_ENABLED: "true",
        WAVE_ACCESS_TOKEN: "t",
      })
    ).toBeNull();
  });

  it("explains the flag being off", () => {
    expect(waveInvoicingEnabledError(complete, {})).toContain(
      "WAVE_INVOICING_ENABLED"
    );
  });

  it("explains incomplete settings", () => {
    expect(
      waveInvoicingEnabledError(
        { ...complete, hstSalesTaxId: "" },
        { WAVE_INVOICING_ENABLED: "true", WAVE_ACCESS_TOKEN: "t" }
      )
    ).toContain("not fully configured");
  });

  it("explains a missing token/business id", () => {
    expect(
      waveInvoicingEnabledError(complete, { WAVE_INVOICING_ENABLED: "true" })
    ).toContain("token or business id");
  });
});

describe("idempotency guards", () => {
  const paidOrder: WavePaymentGuardShape = {
    waveInvoiceId: "wave-1",
    wavePaymentId: null,
    wavePaymentRecordedAt: null,
    paymentStatus: "paid",
  } as WavePaymentGuardShape;

  it("shouldCreateWaveInvoice is false once a wave invoice id exists", () => {
    expect(shouldCreateWaveInvoice({ waveInvoiceId: null } as Order)).toBe(
      true
    );
    expect(shouldCreateWaveInvoice({ waveInvoiceId: "wave-1" } as Order)).toBe(
      false
    );
    expect(
      shouldCreateWaveInvoice({
        waveInvoiceId: "__wave_invoice_claim__",
      } as Order)
    ).toBe(true);
    expect(shouldCreateWaveInvoice(null)).toBe(true);
  });

  it("hasRecordedWavePayment sees wavePaymentId or wavePaymentRecordedAt", () => {
    expect(hasRecordedWavePayment(paidOrder)).toBe(false);
    expect(hasRecordedWavePayment({ ...paidOrder, wavePaymentId: "p1" })).toBe(
      true
    );
    expect(
      hasRecordedWavePayment({
        ...paidOrder,
        wavePaymentRecordedAt: "2026-12-25T00:00:00.000Z",
      })
    ).toBe(true);
    expect(hasRecordedWavePayment(null)).toBe(false);
  });

  it("shouldRecordWavePayment requires an invoice + paid + not yet recorded", () => {
    expect(shouldRecordWavePayment(paidOrder)).toBe(true);
    expect(shouldRecordWavePayment({ ...paidOrder, waveInvoiceId: null })).toBe(
      false
    );
    expect(
      shouldRecordWavePayment({
        ...paidOrder,
        waveInvoiceId: "__wave_invoice_claim__",
      })
    ).toBe(false);
    expect(
      shouldRecordWavePayment({ ...paidOrder, paymentStatus: "unpaid" })
    ).toBe(false);
    expect(shouldRecordWavePayment({ ...paidOrder, wavePaymentId: "p1" })).toBe(
      false
    );
    expect(shouldRecordWavePayment(null)).toBe(false);
  });
});

describe("toWaveOrderLike", () => {
  it("carries the order-level discount from totals", async () => {
    const payload = {
      find: async () => ({
        docs: [{ id: 1, name: "Business Cards" }],
      }),
    };
    const order = {
      id: 7,
      orderNumber: "GEM-1530",
      items: [
        {
          product: 1,
          quantity: 1,
          lineTotal: 100,
          designFee: 0,
          options: { labels: ["Gloss"] },
        },
      ],
      totals: {
        subtotal: 100,
        discount: 20,
        tax: 10.4,
        shipping: 5,
        total: 90.4,
      },
    };

    const result = await toWaveOrderLike(payload as never, order as never);

    expect(result.discount).toBe(20);
    expect(result.shipping).toBe(5);
    expect(result.items).toEqual([
      { description: "Business Cards — Gloss", lineTotal: 100, designFee: 0 },
    ]);
  });
});

describe("toWaveAddress", () => {
  it("maps a Gemprint address to Wave's AddressInput", () => {
    expect(
      toWaveAddress({
        id: 1,
        line1: "10 Dundas St E",
        line2: null,
        city: "Toronto",
        province: "ON",
        postalCode: "M5B 2G9",
        country: "Canada",
      } as never)
    ).toEqual({
      addressLine1: "10 Dundas St E",
      addressLine2: undefined,
      city: "Toronto",
      provinceCode: "ON",
      postalCode: "M5B 2G9",
      countryCode: "CA",
    });
  });

  it("returns null when there is no line1", () => {
    expect(toWaveAddress(null)).toBeNull();
    expect(toWaveAddress({ id: 1, line1: "" } as never)).toBeNull();
  });
});
