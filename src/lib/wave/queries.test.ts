import { describe, expect, it } from "vitest";
import { WaveSettings } from "@/globals/WaveSettings";
import {
  addDaysToIsoDate,
  buildInvoiceInputFromOrder,
  buildInvoiceItems,
  invoiceCreate,
  toIsoDate,
} from "./queries";
import type { WaveInvoiceSettings, WaveOrderLike } from "./types";

const SETTINGS: WaveInvoiceSettings = {
  businessId: "business-1",
  productId: "product-1",
  hstSalesTaxId: "sales-tax-hst-13",
  dueDays: 0,
};

const ORDER: WaveOrderLike = {
  orderNumber: "GP-2026-0042",
  items: [
    {
      description: "Business Cards · 3.5 x 1.75 — 250 × 1 Side",
      lineTotal: 88.5,
      designFee: 25,
    },
    {
      description: "Postcards · 4 x 6 — 100 × 2-sided",
      lineTotal: 25,
      designFee: 0,
    },
  ],
  shipping: 20,
};

describe("date helpers", () => {
  it("formats a UTC date as YYYY-MM-DD", () => {
    expect(toIsoDate(new Date("2026-12-25T15:30:00.000Z"))).toBe("2026-12-25");
  });

  it("adds days across month/year boundaries", () => {
    expect(addDaysToIsoDate("2026-12-25", 0)).toBe("2026-12-25");
    expect(addDaysToIsoDate("2026-12-25", 14)).toBe("2027-01-08");
  });
});

describe("buildInvoiceItems", () => {
  it("maps each line to an item with the HST tax and quantity 1", () => {
    const items = buildInvoiceItems(ORDER, SETTINGS);

    expect(items).toHaveLength(4);

    expect(items[0]).toEqual({
      productId: "product-1",
      description: "Business Cards · 3.5 x 1.75 — 250 × 1 Side",
      quantity: 1,
      unitPrice: 88.5,
      taxes: [{ salesTaxId: "sales-tax-hst-13" }],
    });
    expect(items[1].unitPrice).toBe(25);
  });

  it("sums design fees into one Design service line", () => {
    const items = buildInvoiceItems(ORDER, SETTINGS);

    expect(items[2]).toEqual({
      productId: "product-1",
      description: "Design service",
      quantity: 1,
      unitPrice: 25,
      taxes: [{ salesTaxId: "sales-tax-hst-13" }],
    });
  });

  it("adds a Delivery line only when shipping is non-zero", () => {
    expect(buildInvoiceItems(ORDER, SETTINGS)[3]).toEqual({
      productId: "product-1",
      description: "Delivery",
      quantity: 1,
      unitPrice: 20,
      taxes: [{ salesTaxId: "sales-tax-hst-13" }],
    });

    const pickup = buildInvoiceItems({ ...ORDER, shipping: 0 }, SETTINGS);
    expect(pickup).toHaveLength(3);
  });

  it("omits the design line when every fee is zero", () => {
    const noDesign = buildInvoiceItems(
      {
        ...ORDER,
        items: ORDER.items.map((line) => ({ ...line, designFee: 0 })),
      },
      SETTINGS
    );
    expect(noDesign.map((item) => item.description)).not.toContain(
      "Design service"
    );
  });
});

describe("buildInvoiceInputFromOrder", () => {
  it("builds the Wave input: poNumber = order number, CAD, invoiceNumber omitted", () => {
    const input = buildInvoiceInputFromOrder({
      order: ORDER,
      customerId: "customer-1",
      settings: SETTINGS,
      invoiceDate: "2026-12-25",
    });

    expect(input.businessId).toBe("business-1");
    expect(input.customerId).toBe("customer-1");
    expect(input.currency).toBe("CAD");
    expect(input.status).toBe("SAVED");
    expect(input.poNumber).toBe("GP-2026-0042");
    expect(input.invoiceNumber).toBeUndefined();
    expect(input.invoiceDate).toBe("2026-12-25");
    expect(input.dueDate).toBe("2026-12-25");
    expect(input.items).toHaveLength(4);
    for (const item of input.items) {
      expect(item.taxes).toEqual([{ salesTaxId: "sales-tax-hst-13" }]);
    }
  });

  it("defaults dueDate to invoiceDate + dueDays", () => {
    const input = buildInvoiceInputFromOrder({
      order: ORDER,
      customerId: "customer-1",
      settings: { ...SETTINGS, dueDays: 14 },
      invoiceDate: "2026-12-25",
    });
    expect(input.dueDate).toBe("2027-01-08");
  });

  it("honours an explicit dueDate and status override", () => {
    const input = buildInvoiceInputFromOrder({
      order: ORDER,
      customerId: "customer-1",
      settings: SETTINGS,
      invoiceDate: "2026-12-25",
      dueDate: "2027-01-31",
      status: "DRAFT",
      memo: "Thanks for your order",
    });
    expect(input.dueDate).toBe("2027-01-31");
    expect(input.status).toBe("DRAFT");
    expect(input.memo).toBe("Thanks for your order");
  });
});

describe("operation gate", () => {
  it("invoiceCreate is a skipped no-op when invoicing is off", async () => {
    const result = await invoiceCreate(
      buildInvoiceInputFromOrder({
        order: ORDER,
        customerId: "customer-1",
        settings: SETTINGS,
      }),
      { env: {} }
    );
    expect(result).toEqual({ skipped: true });
  });
});

describe("WaveSettings global defaults", () => {
  const fieldByName = (name: string) =>
    (WaveSettings.fields ?? []).find(
      (field) => (field as { name?: string }).name === name
    ) as { defaultValue?: unknown } | undefined;

  it("sendEmail defaults to true", () => {
    expect(fieldByName("sendEmail")?.defaultValue).toBe(true);
  });

  it("dueDays defaults to 0 (due on receipt)", () => {
    expect(fieldByName("dueDays")?.defaultValue).toBe(0);
  });
});
