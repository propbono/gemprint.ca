import { WaveSettings } from "@/globals/WaveSettings";
import { describe, expect, it } from "vitest";
import {
  addDaysToIsoDate,
  buildInvoiceInputFromOrder,
  buildInvoiceItems,
  computeNextInvoiceNumber,
  formatInvoiceNumber,
  getInvoice,
  invoiceApprove,
  invoiceCreate,
  invoicePaymentCreateManual,
  invoiceSend,
  listAllInvoiceEntries,
  listRecentInvoiceNumbers,
  moneyToDecimalString,
  quantityToDecimalString,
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
      quantity: "1",
      unitPrice: "88.50",
      taxes: [{ salesTaxId: "sales-tax-hst-13" }],
    });
    expect(items[1].unitPrice).toBe("25.00");
  });

  it("sums design fees into one Design service line", () => {
    const items = buildInvoiceItems(ORDER, SETTINGS);

    expect(items[2]).toEqual({
      productId: "product-1",
      description: "Design service",
      quantity: "1",
      unitPrice: "25.00",
      taxes: [{ salesTaxId: "sales-tax-hst-13" }],
    });
  });

  it("adds a Delivery line only when shipping is non-zero", () => {
    expect(buildInvoiceItems(ORDER, SETTINGS)[3]).toEqual({
      productId: "product-1",
      description: "Delivery",
      quantity: "1",
      unitPrice: "20.00",
      taxes: [{ salesTaxId: "sales-tax-hst-13" }],
    });

    const pickup = buildInvoiceItems({ ...ORDER, shipping: 0 }, SETTINGS);
    expect(pickup).toHaveLength(3);
  });

  it("adds a taxable negative Discount line when the order has a discount", () => {
    const items = buildInvoiceItems({ ...ORDER, discount: 20 }, SETTINGS);

    expect(items).toHaveLength(5);
    expect(items[3]).toEqual({
      productId: "product-1",
      description: "Discount",
      quantity: "1",
      unitPrice: "-20.00",
      taxes: [{ salesTaxId: "sales-tax-hst-13" }],
    });
    expect(items[4].description).toBe("Delivery");
    const net = items.reduce(
      (sum, item) => sum + Number(item.unitPrice) * Number(item.quantity),
      0
    );
    expect(net).toBe(138.5);
  });

  it("caps the invoice Discount line at the merchandise subtotal", () => {
    const items = buildInvoiceItems({ ...ORDER, discount: 500 }, SETTINGS);

    expect(items[3].description).toBe("Discount");
    expect(items[3].unitPrice).toBe("-138.50");
  });

  it("omits the Discount line when the order has no discount", () => {
    const items = buildInvoiceItems({ ...ORDER, discount: 0 }, SETTINGS);

    expect(items.map((item) => item.description)).not.toContain("Discount");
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

describe("computeNextInvoiceNumber", () => {
  it("formats a sequence as GEM-Invoice-####", () => {
    expect(formatInvoiceNumber(1)).toBe("GEM-Invoice-0001");
    expect(formatInvoiceNumber(527)).toBe("GEM-Invoice-0527");
    expect(formatInvoiceNumber(12345)).toBe("GEM-Invoice-12345");
  });

  it("continues the series from the max matching number", () => {
    expect(
      computeNextInvoiceNumber(["GEM-Invoice-0525", "GEM-Invoice-0526"])
    ).toBe("GEM-Invoice-0527");
  });

  it("ignores non-matching and malformed numbers", () => {
    expect(
      computeNextInvoiceNumber(["INV-9999", "GEM-Invoice-abc", "GP-0001"])
    ).toBe("GEM-Invoice-0001");
    expect(
      computeNextInvoiceNumber(["GEM-Invoice-0526", "GEM-Invoice-0525", ""])
    ).toBe("GEM-Invoice-0527");
  });

  it("starts at GEM-Invoice-0001 when nothing matches", () => {
    expect(computeNextInvoiceNumber([])).toBe("GEM-Invoice-0001");
    expect(computeNextInvoiceNumber(["INV-123"])).toBe("GEM-Invoice-0001");
  });
});

describe("buildInvoiceInputFromOrder", () => {
  it("builds the Wave input: poNumber = order number, CAD, explicit invoiceNumber", () => {
    const input = buildInvoiceInputFromOrder({
      order: ORDER,
      customerId: "customer-1",
      settings: SETTINGS,
      invoiceNumber: "GEM-Invoice-0527",
      invoiceDate: "2026-12-25",
    });

    expect(input.businessId).toBe("business-1");
    expect(input.customerId).toBe("customer-1");
    expect(input.currency).toBe("CAD");
    expect(input.exchangeRate).toBe("1");
    expect(input.status).toBe("SAVED");
    expect(input.poNumber).toBe("GP-2026-0042");
    expect(input.invoiceNumber).toBe("GEM-Invoice-0527");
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
      invoiceNumber: "GEM-Invoice-0527",
      invoiceDate: "2026-12-25",
    });
    expect(input.dueDate).toBe("2027-01-08");
  });

  it("honours an explicit dueDate and status override", () => {
    const input = buildInvoiceInputFromOrder({
      order: ORDER,
      customerId: "customer-1",
      settings: SETTINGS,
      invoiceNumber: "GEM-Invoice-0527",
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
        invoiceNumber: "GEM-Invoice-0527",
      }),
      { env: {} }
    );
    expect(result).toEqual({ skipped: true });
  });
});

describe("decimal string helpers", () => {
  it("serializes money as a fixed two-decimal string", () => {
    expect(moneyToDecimalString(88.5)).toBe("88.50");
    expect(moneyToDecimalString(25)).toBe("25.00");
    expect(moneyToDecimalString(0.1 + 0.2)).toBe("0.30");
    expect(moneyToDecimalString(Number.NaN)).toBe("0.00");
  });

  it("serializes quantities as natural decimal strings", () => {
    expect(quantityToDecimalString(1)).toBe("1");
    expect(quantityToDecimalString(1.5)).toBe("1.5");
  });
});

type FetchInit = {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  signal?: AbortSignal | null;
};

function fakeFetch(body: unknown) {
  const calls: { url: string; init: FetchInit }[] = [];
  const fetchFn = async (url: string, init: FetchInit) => {
    calls.push({ url, init });
    return {
      ok: true,
      status: 200,
      json: async () => body,
    } as unknown as Response;
  };
  return { fetchFn: fetchFn as unknown as typeof fetch, calls };
}

describe("operation gate forwards businessId", () => {
  const ENABLED = { WAVE_INVOICING_ENABLED: "true", WAVE_ACCESS_TOKEN: "t" };

  it("invoiceApprove forwards the business id to the gate", async () => {
    const { fetchFn, calls } = fakeFetch({
      data: { invoiceApprove: { didSucceed: true } },
    });
    const result = await invoiceApprove(
      "business-1",
      { invoiceId: "i1" },
      { env: ENABLED, fetchFn }
    );
    expect(result).toEqual({
      skipped: false,
      ok: true,
      data: { invoiceApprove: { didSucceed: true } },
    });
    expect(calls).toHaveLength(1);
  });

  it("invoiceSend forwards the business id to the gate", async () => {
    const { fetchFn, calls } = fakeFetch({
      data: { invoiceSend: { didSucceed: true } },
    });
    const result = await invoiceSend(
      "business-1",
      { invoiceId: "i1", to: ["a@b.c"] },
      { env: ENABLED, fetchFn }
    );
    expect(result).toMatchObject({ skipped: false, ok: true });
    expect(calls).toHaveLength(1);
  });

  it("invoicePaymentCreateManual forwards the business id to the gate", async () => {
    const { fetchFn, calls } = fakeFetch({
      data: {
        invoicePaymentCreateManual: {
          didSucceed: true,
          invoicePayment: { id: "p1" },
        },
      },
    });
    const result = await invoicePaymentCreateManual(
      "business-1",
      {
        invoiceId: "i1",
        paymentAccountId: "acct-1",
        amount: "123.45",
        paymentDate: "2026-12-25",
        paymentMethod: "OTHER",
        exchangeRate: "1",
      },
      { env: ENABLED, fetchFn }
    );
    expect(result).toMatchObject({ skipped: false, ok: true });
    expect(calls).toHaveLength(1);
  });

  it("getInvoice forwards the business id to the gate", async () => {
    const { fetchFn, calls } = fakeFetch({ data: { invoice: { id: "i1" } } });
    const result = await getInvoice("business-1", "i1", {
      env: ENABLED,
      fetchFn,
    });
    expect(result).toMatchObject({ skipped: false, ok: true });
    expect(calls).toHaveLength(1);
  });

  it("skips without hitting the network when the business id is absent", async () => {
    const { fetchFn, calls } = fakeFetch({ data: {} });
    const result = await getInvoice("", "i1", { env: ENABLED, fetchFn });
    expect(result).toEqual({ skipped: true });
    expect(calls).toHaveLength(0);
  });
});

describe("listRecentInvoiceNumbers", () => {
  const ENABLED_LIST = {
    WAVE_INVOICING_ENABLED: "true",
    WAVE_ACCESS_TOKEN: "t",
  };

  it("paginates through every page and returns the raw invoice numbers", async () => {
    const calls: { init: FetchInit }[] = [];
    const fetchFn = async (url: string, init: FetchInit) => {
      calls.push({ init });
      const variables = JSON.parse(init.body ?? "{}").variables as {
        page?: number;
      };
      const page = variables.page ?? 1;
      return {
        ok: true,
        status: 200,
        json: async () =>
          page === 1
            ? {
                data: {
                  business: {
                    invoices: {
                      pageInfo: {
                        currentPage: 1,
                        totalPages: 2,
                        totalCount: 2,
                      },
                      edges: [
                        {
                          node: { id: "i1", invoiceNumber: "GEM-Invoice-0525" },
                        },
                      ],
                    },
                  },
                },
              }
            : {
                data: {
                  business: {
                    invoices: {
                      pageInfo: {
                        currentPage: 2,
                        totalPages: 2,
                        totalCount: 2,
                      },
                      edges: [
                        {
                          node: { id: "i2", invoiceNumber: "GEM-Invoice-0526" },
                        },
                      ],
                    },
                  },
                },
              },
      } as unknown as Response;
    };

    const result = await listRecentInvoiceNumbers("business-1", {
      env: ENABLED_LIST,
      fetchFn: fetchFn as unknown as typeof fetch,
    });

    expect(result).toEqual({
      skipped: false,
      ok: true,
      data: ["GEM-Invoice-0525", "GEM-Invoice-0526"],
    });
    expect(calls).toHaveLength(2);
  });

  it("is a skipped no-op when invoicing is off", async () => {
    const result = await listRecentInvoiceNumbers("business-1", { env: {} });
    expect(result).toEqual({ skipped: true });
  });
});

describe("listAllInvoiceEntries pagination", () => {
  const ENABLED_LIST = {
    WAVE_INVOICING_ENABLED: "true",
    WAVE_ACCESS_TOKEN: "t",
  };

  it("returns id, invoice number, and poNumber for each entry", async () => {
    const fetchFn = async () =>
      ({
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            business: {
              invoices: {
                pageInfo: { currentPage: 1, totalPages: 1, totalCount: 1 },
                edges: [
                  {
                    node: {
                      id: "i1",
                      invoiceNumber: "GEM-Invoice-0525",
                      poNumber: "GEM-1530",
                    },
                  },
                ],
              },
            },
          },
        }),
      }) as unknown as Response;

    const result = await listAllInvoiceEntries("business-1", {
      env: ENABLED_LIST,
      fetchFn: fetchFn as unknown as typeof fetch,
    });

    expect(result).toEqual({
      skipped: false,
      ok: true,
      data: [
        {
          id: "i1",
          invoiceNumber: "GEM-Invoice-0525",
          poNumber: "GEM-1530",
        },
      ],
    });
  });

  it("stops on a short final page when totalPages is missing", async () => {
    const calls: { page: number }[] = [];
    const fetchFn = async (_url: string, init: FetchInit) => {
      const variables = JSON.parse(init.body ?? "{}").variables as {
        page?: number;
      };
      calls.push({ page: variables.page ?? 1 });
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            business: {
              invoices: {
                pageInfo: {
                  currentPage: variables.page ?? 1,
                  totalPages: null,
                  totalCount: null,
                },
                edges: [
                  { node: { id: "i1", invoiceNumber: "GEM-Invoice-0525" } },
                ],
              },
            },
          },
        }),
      } as unknown as Response;
    };

    const result = await listRecentInvoiceNumbers("business-1", {
      env: ENABLED_LIST,
      fetchFn: fetchFn as unknown as typeof fetch,
    });

    expect(result).toMatchObject({ skipped: false, ok: true });
    expect(calls).toHaveLength(1);
  });

  it("returns every number past the old 10,000-invoice cap instead of truncating", async () => {
    // 120 pages x 100 invoices = 12,000 invoices. The previous fixed 100-page
    // loop silently stopped at 10,000, which made every later number invisible
    // and let the next invoice reuse an existing number.
    const TOTAL = 12_000;
    const fetchFn = async (_url: string, init: FetchInit) => {
      const variables = JSON.parse(init.body ?? "{}").variables as {
        page?: number;
        pageSize?: number;
      };
      const page = variables.page ?? 1;
      const pageSize = variables.pageSize ?? 100;
      const start = (page - 1) * pageSize;
      const pageCount = Math.max(0, Math.min(pageSize, TOTAL - start));
      const edges = Array.from({ length: pageCount }, (_unused, index) => ({
        node: {
          id: `i-${start + index + 1}`,
          invoiceNumber: formatInvoiceNumber(start + index + 1),
          poNumber: `GEM-${start + index + 1}`,
        },
      }));
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            business: {
              invoices: {
                pageInfo: {
                  currentPage: page,
                  totalPages: Math.ceil(TOTAL / pageSize),
                  totalCount: TOTAL,
                },
                edges,
              },
            },
          },
        }),
      } as unknown as Response;
    };

    const result = await listRecentInvoiceNumbers("business-1", {
      env: ENABLED_LIST,
      fetchFn: fetchFn as unknown as typeof fetch,
    });

    if (result.skipped) throw new Error("expected a result");
    if (!result.ok) throw new Error(result.error.message);
    expect(result.data).toHaveLength(TOTAL);
    expect(result.data).toContain("GEM-Invoice-12000");
    expect(computeNextInvoiceNumber(result.data)).toBe("GEM-Invoice-12001");
  });

  it("returns an explicit error instead of a silent partial list at the safety cap", async () => {
    // `totalPages` is huge but finite, so the loop never hits the end and must
    // trip the safety cap rather than silently truncating.
    const fetchFn = async (_url: string, init: FetchInit) => {
      const variables = JSON.parse(init.body ?? "{}").variables as {
        page?: number;
      };
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            business: {
              invoices: {
                pageInfo: {
                  currentPage: variables.page ?? 1,
                  totalPages: 999999999,
                  totalCount: 999999999,
                },
                edges: [],
              },
            },
          },
        }),
      } as unknown as Response;
    };

    const result = await listRecentInvoiceNumbers("business-1", {
      env: ENABLED_LIST,
      fetchFn: fetchFn as unknown as typeof fetch,
    });

    expect(result).toMatchObject({ skipped: false, ok: false });
    if (result.skipped) throw new Error("expected a failure");
    if (result.ok) throw new Error("expected a failure");
    expect(result.error.code).toBe("pagination");
    expect(result.error.message).toContain("partial");
  });
});

describe("WaveSettings global defaults", () => {
  const fieldByName = (name: string) =>
    (WaveSettings.fields ?? []).find(
      (field) => (field as { name?: string }).name === name
    ) as { defaultValue?: unknown } | undefined;

  it("sendEmail defaults to false (Wave email sending is off)", () => {
    expect(fieldByName("sendEmail")?.defaultValue).toBe(false);
  });

  it("dueDays defaults to 0 (due on receipt)", () => {
    expect(fieldByName("dueDays")?.defaultValue).toBe(0);
  });
});
