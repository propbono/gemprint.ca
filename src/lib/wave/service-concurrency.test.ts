// @vitest-environment node
import type { Order } from "@/payload-types";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getPayload: vi.fn(),
  customerCreate: vi.fn(),
  getInvoice: vi.fn(),
  invoiceCreate: vi.fn(),
  invoicePaymentCreateManual: vi.fn(),
  listAllInvoiceEntries: vi.fn(),
  listCustomersByEmail: vi.fn(),
  listRecentInvoiceNumbers: vi.fn(),
  sendInvoiceReady: vi.fn(),
}));

vi.mock("payload", async (importOriginal) => {
  const actual = await importOriginal<typeof import("payload")>();
  return { ...actual, getPayload: mocks.getPayload };
});

vi.mock("./queries", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./queries")>();
  return {
    ...actual,
    customerCreate: mocks.customerCreate,
    getInvoice: mocks.getInvoice,
    invoiceCreate: mocks.invoiceCreate,
    invoicePaymentCreateManual: mocks.invoicePaymentCreateManual,
    listAllInvoiceEntries: mocks.listAllInvoiceEntries,
    listCustomersByEmail: mocks.listCustomersByEmail,
    listRecentInvoiceNumbers: mocks.listRecentInvoiceNumbers,
  };
});

vi.mock("@/lib/emails", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/emails")>();
  return { ...actual, sendInvoiceReady: mocks.sendInvoiceReady };
});

import {
  createWaveInvoiceForOrder,
  recordWavePaymentForOrder,
  releaseWaveInvoiceClaim,
} from "./service";

const SETTINGS = {
  businessId: "biz-1",
  hstSalesTaxId: "hst-1",
  productId: "product-1",
  paymentAccountId: "acct-1",
  sendEmail: false,
  dueDays: 0,
};

function fakeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: 7,
    orderNumber: "GEM-1530",
    client: 42,
    channel: "site",
    jobStatus: "paid",
    invoiceStatus: "none",
    paymentStatus: "unpaid",
    items: [
      {
        id: "item-1",
        product: 1,
        quantity: 1,
        lineTotal: 100,
        designFee: 0,
        unitPrice: 100,
        priceSource: "catalog",
        options: null,
      },
    ],
    totals: { subtotal: 100, tax: 13, shipping: 0, total: 113 },
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  } as Order;
}

type UpdateArgs = {
  collection?: string;
  id?: unknown;
  where?: unknown;
  data?: Record<string, unknown>;
  overrideAccess?: boolean;
};

/**
 * A fake Payload whose `update` mirrors the real contract: `where`-based calls
 * (the atomic claim) return `{ docs, errors }`, and `id`-based calls return the
 * merged document (or throw). Tests drive the claim outcome via `claimWins`.
 */
function makePayload(
  orderQueue: Order[],
  options: {
    claimWins?: boolean;
    onUpdateById?: (args: UpdateArgs) => Order | Promise<Order>;
    onWhereUpdate?: (
      args: UpdateArgs
    ) =>
      | { docs: unknown[]; errors: unknown[] }
      | Promise<{ docs: unknown[]; errors: unknown[] }>;
  } = {}
) {
  const updates: UpdateArgs[] = [];
  const byIdCalls: UpdateArgs[] = [];

  const payload = {
    findByID: vi.fn(async ({ collection }: { collection: string }) => {
      if (collection === "orders") {
        const next = orderQueue.shift();
        if (!next) throw new Error("no order left in the queue");
        return next;
      }
      if (collection === "clients") {
        return { id: 42, name: "Amina", email: "amina@example.com" };
      }
      return null;
    }),
    findGlobal: vi.fn(async () => SETTINGS),
    find: vi.fn(async () => ({ docs: [{ id: 1, name: "Print order" }] })),
    update: vi.fn(async (args: UpdateArgs) => {
      updates.push(args);
      if (args.where) {
        if (options.onWhereUpdate) {
          return options.onWhereUpdate(args);
        }
        const docs =
          options.claimWins === false ? [] : [orderQueue[0] ?? fakeOrder()];
        return { docs, errors: [] };
      }
      byIdCalls.push(args);
      if (options.onUpdateById) {
        return options.onUpdateById(args);
      }
      return { ...(orderQueue[0] ?? fakeOrder()), ...args.data } as Order;
    }),
  };

  return { payload, updates, byIdCalls };
}

function enableWave() {
  vi.stubEnv("WAVE_INVOICING_ENABLED", "true");
  vi.stubEnv("WAVE_ACCESS_TOKEN", "test-token");
}

const INVOICE_CREATED = {
  skipped: false,
  ok: true,
  data: {
    invoiceCreate: {
      didSucceed: true,
      inputErrors: [],
      invoice: {
        id: "wave-inv-1",
        invoiceNumber: "GEM-Invoice-0527",
        status: "UNSENT",
        viewUrl: "https://wave.example/view",
        pdfUrl: "https://wave.example/pdf",
      },
    },
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.sendInvoiceReady.mockResolvedValue({ status: "sent" });
  mocks.listCustomersByEmail.mockResolvedValue({
    skipped: false,
    ok: true,
    data: { business: { customers: { edges: [{ node: { id: "cust-1" } }] } } },
  });
  mocks.listRecentInvoiceNumbers.mockResolvedValue({
    skipped: false,
    ok: true,
    data: ["GEM-Invoice-0526"],
  });
  mocks.invoiceCreate.mockResolvedValue(INVOICE_CREATED);
});

describe("createWaveInvoiceForOrder concurrency", () => {
  it("wins the atomic claim and creates exactly one invoice", async () => {
    enableWave();
    const { payload, updates } = makePayload([fakeOrder()]);
    mocks.getPayload.mockResolvedValue(payload);

    const result = await createWaveInvoiceForOrder(7);

    expect(result).toMatchObject({
      ok: true,
      alreadyInvoiced: false,
      invoiceId: "wave-inv-1",
      invoiceNumber: "GEM-Invoice-0527",
    });
    expect(mocks.invoiceCreate).toHaveBeenCalledTimes(1);

    const claim = updates.find((u) => u.where != null);
    expect(claim).toBeDefined();
    expect(claim?.data).toEqual({
      waveInvoiceId: "__wave_invoice_claim__",
      waveInvoiceNumber: "GEM-Invoice-0527",
      waveInvoiceNumberClaim: "GEM-Invoice-0527",
      waveInvoiceClaimedAt: expect.any(String),
    });
  });

  it("keeps the invoice-number reservation after finalize so no second order can take it", async () => {
    enableWave();
    const { payload, byIdCalls } = makePayload([fakeOrder()]);
    mocks.getPayload.mockResolvedValue(payload);

    const result = await createWaveInvoiceForOrder(7);

    expect(result).toMatchObject({ ok: true, invoiceId: "wave-inv-1" });
    const finalize = byIdCalls.find(
      (u) => u.data?.waveInvoiceId === "wave-inv-1"
    );
    expect(finalize?.data).toMatchObject({
      waveInvoiceNumber: "GEM-Invoice-0527",
      waveInvoiceNumberClaim: "GEM-Invoice-0527",
    });
  });

  it("loses the atomic claim and short-circuits without creating", async () => {
    enableWave();
    // First load: no invoice yet (proceeds to claim). Second load: the winner
    // already wrote the real id.
    const { payload } = makePayload(
      [fakeOrder(), fakeOrder({ waveInvoiceId: "wave-inv-1" })],
      { claimWins: false }
    );
    mocks.getPayload.mockResolvedValue(payload);

    const result = await createWaveInvoiceForOrder(7);

    expect(result).toMatchObject({ ok: true, alreadyInvoiced: true });
    expect(mocks.invoiceCreate).not.toHaveBeenCalled();
  });

  it("retries a fresh number when Wave rejects a duplicate invoice number", async () => {
    enableWave();
    const { payload, updates } = makePayload([fakeOrder()]);
    mocks.getPayload.mockResolvedValue(payload);

    mocks.listRecentInvoiceNumbers
      .mockResolvedValueOnce({
        skipped: false,
        ok: true,
        data: ["GEM-Invoice-0526"],
      })
      .mockResolvedValueOnce({
        skipped: false,
        ok: true,
        data: ["GEM-Invoice-0526", "GEM-Invoice-0527"],
      });
    mocks.invoiceCreate
      .mockResolvedValueOnce({
        skipped: false,
        ok: false,
        error: new Error("Invoice number already exists"),
      })
      .mockResolvedValueOnce({
        skipped: false,
        ok: true,
        data: {
          invoiceCreate: {
            didSucceed: true,
            inputErrors: [],
            invoice: {
              id: "wave-inv-2",
              invoiceNumber: "GEM-Invoice-0528",
              status: "UNSENT",
              viewUrl: "https://wave.example/view",
              pdfUrl: "https://wave.example/pdf",
            },
          },
        },
      });

    const result = await createWaveInvoiceForOrder(7);

    expect(result).toMatchObject({
      ok: true,
      invoiceId: "wave-inv-2",
      invoiceNumber: "GEM-Invoice-0528",
    });
    expect(mocks.invoiceCreate).toHaveBeenCalledTimes(2);
    expect(mocks.listRecentInvoiceNumbers).toHaveBeenCalledTimes(2);
    // The claim's stored number was advanced on retry.
    const claimNumberUpdates = updates
      .filter((u) => u.where != null)
      .map((u) => u.data?.waveInvoiceNumber);
    expect(claimNumberUpdates).toEqual([
      "GEM-Invoice-0527",
      "GEM-Invoice-0528",
    ]);
  });

  it("reconciles a stuck claim by adopting the Wave invoice it created", async () => {
    enableWave();
    // First load returns a stuck sentinel + the number it stored.
    const { payload } = makePayload([
      fakeOrder({
        waveInvoiceId: "__wave_invoice_claim__",
        waveInvoiceNumber: "GEM-Invoice-0527",
      }),
    ]);
    mocks.getPayload.mockResolvedValue(payload);
    mocks.listAllInvoiceEntries.mockResolvedValue({
      skipped: false,
      ok: true,
      data: [
        {
          id: "wave-inv-1",
          invoiceNumber: "GEM-Invoice-0527",
          poNumber: "GEM-1530",
        },
      ],
    });

    const result = await createWaveInvoiceForOrder(7);

    expect(result).toMatchObject({
      ok: true,
      alreadyInvoiced: true,
      invoiceId: "wave-inv-1",
    });
    expect(mocks.invoiceCreate).not.toHaveBeenCalled();
  });

  it("keeps the invoice-number reservation when adopting a reconciled invoice", async () => {
    enableWave();
    const { payload, updates } = makePayload([
      fakeOrder({
        waveInvoiceId: "__wave_invoice_claim__",
        waveInvoiceNumber: "GEM-Invoice-0527",
        waveInvoiceNumberClaim: "GEM-Invoice-0527",
      }),
    ]);
    mocks.getPayload.mockResolvedValue(payload);
    mocks.listAllInvoiceEntries.mockResolvedValue({
      skipped: false,
      ok: true,
      data: [
        {
          id: "wave-inv-1",
          invoiceNumber: "GEM-Invoice-0527",
          poNumber: "GEM-1530",
        },
      ],
    });

    const result = await createWaveInvoiceForOrder(7);

    expect(result).toMatchObject({ ok: true, alreadyInvoiced: true });
    const adoption = updates.find(
      (u) => u.id === 7 && u.data?.waveInvoiceId === "wave-inv-1"
    );
    expect(adoption?.data).toMatchObject({
      waveInvoiceNumber: "GEM-Invoice-0527",
      waveInvoiceNumberClaim: "GEM-Invoice-0527",
    });
  });

  it("reconciles a stuck claim on a paid order and records its payment once", async () => {
    enableWave();
    const healedOrder = fakeOrder({
      paymentStatus: "paid",
      paidAt: "2026-01-02T00:00:00.000Z",
      waveInvoiceId: "wave-inv-1",
      waveInvoiceNumber: "GEM-Invoice-0527",
    });
    const { payload } = makePayload([
      fakeOrder({
        paymentStatus: "paid",
        paidAt: "2026-01-02T00:00:00.000Z",
        waveInvoiceId: "__wave_invoice_claim__",
        waveInvoiceNumber: "GEM-Invoice-0527",
      }),
      healedOrder,
      fakeOrder({
        ...healedOrder,
        wavePaymentId: "payment-1",
        wavePaymentRecordedAt: "2026-01-02T00:00:00.000Z",
      }),
    ]);
    mocks.getPayload.mockResolvedValue(payload);
    mocks.listAllInvoiceEntries.mockResolvedValue({
      skipped: false,
      ok: true,
      data: [
        {
          id: "wave-inv-1",
          invoiceNumber: "GEM-Invoice-0527",
          poNumber: "GEM-1530",
        },
      ],
    });
    mocks.invoicePaymentCreateManual.mockResolvedValue({
      skipped: false,
      ok: true,
      data: {
        invoicePaymentCreateManual: {
          didSucceed: true,
          inputErrors: [],
          invoicePayment: { id: "payment-1" },
        },
      },
    });
    mocks.getInvoice.mockResolvedValue({
      skipped: false,
      ok: true,
      data: { invoice: { id: "wave-inv-1", status: "PAID" } },
    });

    const result = await createWaveInvoiceForOrder(7);

    expect(result).toMatchObject({
      ok: true,
      alreadyInvoiced: true,
      invoiceId: "wave-inv-1",
      paymentRecorded: true,
    });
    expect(mocks.invoiceCreate).not.toHaveBeenCalled();
    expect(mocks.invoicePaymentCreateManual).toHaveBeenCalledTimes(1);
  });

  it("keeps the claim on a lost Wave response and adopts the created invoice on retry", async () => {
    enableWave();
    mocks.invoiceCreate.mockResolvedValue({
      skipped: false,
      ok: false,
      error: new Error("network down"),
    });
    mocks.listAllInvoiceEntries.mockResolvedValue({
      skipped: false,
      ok: true,
      data: [
        {
          id: "wave-inv-1",
          invoiceNumber: "GEM-Invoice-0527",
          poNumber: "GEM-1530",
        },
      ],
    });

    const { payload, updates } = makePayload([
      fakeOrder(),
      fakeOrder({
        waveInvoiceId: "__wave_invoice_claim__",
        waveInvoiceNumber: "GEM-Invoice-0527",
      }),
    ]);
    mocks.getPayload.mockResolvedValue(payload);

    const first = await createWaveInvoiceForOrder(7);
    expect(first.ok).toBe(false);

    const second = await createWaveInvoiceForOrder(7);
    expect(second).toMatchObject({
      ok: true,
      alreadyInvoiced: true,
      invoiceId: "wave-inv-1",
    });

    expect(mocks.invoiceCreate).toHaveBeenCalledTimes(1);
    const releases = updates.filter(
      (u) => u.where != null && u.data?.waveInvoiceId === ""
    );
    expect(releases).toHaveLength(0);
  });

  it("reserves the next number when another order already holds the candidate", async () => {
    enableWave();
    let whereCalls = 0;
    const { payload, updates } = makePayload([fakeOrder()], {
      onWhereUpdate: async () => {
        whereCalls += 1;
        if (whereCalls === 1) {
          throw new Error(
            'duplicate key value violates unique constraint "orders_wave_invoice_number_claim_idx"'
          );
        }
        return { docs: [fakeOrder()], errors: [] };
      },
    });
    mocks.getPayload.mockResolvedValue(payload);

    const result = await createWaveInvoiceForOrder(7);

    expect(result).toMatchObject({ ok: true });
    expect(mocks.invoiceCreate).toHaveBeenCalledTimes(1);
    expect(mocks.invoiceCreate.mock.calls[0][0].invoiceNumber).toBe(
      "GEM-Invoice-0528"
    );
    const claimNumbers = updates
      .filter((u) => u.where != null)
      .map((u) => u.data?.waveInvoiceNumber);
    expect(claimNumbers).toEqual(["GEM-Invoice-0527", "GEM-Invoice-0528"]);
  });

  it("releases a stale claim when the invoice number belongs to another order", async () => {
    enableWave();
    const { payload, updates } = makePayload([
      fakeOrder({
        waveInvoiceId: "__wave_invoice_claim__",
        waveInvoiceNumber: "GEM-Invoice-0527",
      }),
      fakeOrder(),
    ]);
    mocks.getPayload.mockResolvedValue(payload);
    mocks.listAllInvoiceEntries.mockResolvedValue({
      skipped: false,
      ok: true,
      data: [
        {
          id: "wave-inv-other",
          invoiceNumber: "GEM-Invoice-0527",
          poNumber: "GEM-9999",
        },
      ],
    });

    const result = await createWaveInvoiceForOrder(7);

    expect(result).toMatchObject({ ok: true, alreadyInvoiced: false });
    expect(mocks.invoiceCreate).toHaveBeenCalledTimes(1);
    const releases = updates.filter(
      (u) => u.where != null && u.data?.waveInvoiceId === ""
    );
    expect(releases).toHaveLength(1);
    expect(releases[0].data).toMatchObject({ waveInvoiceNumberClaim: null });
  });

  it("keeps a stuck claim when the invoice number is not yet visible in Wave", async () => {
    enableWave();
    const { payload, updates } = makePayload([
      fakeOrder({
        waveInvoiceId: "__wave_invoice_claim__",
        waveInvoiceNumber: "GEM-Invoice-0527",
        waveInvoiceClaimedAt: "2026-01-02T03:04:05.000Z",
      }),
    ]);
    mocks.getPayload.mockResolvedValue(payload);
    mocks.listAllInvoiceEntries.mockResolvedValue({
      skipped: false,
      ok: true,
      data: [],
    });

    const result = await createWaveInvoiceForOrder(7);

    expect(result).toMatchObject({
      ok: false,
      error: expect.stringContaining("still reconciling"),
    });
    if (!result.ok) {
      expect(result.error).toContain("GEM-Invoice-0527");
      expect(result.error).toContain("GEM-1530");
      expect(result.error).toContain("2026-01-02T03:04:05.000Z");
      expect(result.error).toContain("Retry in a few minutes");
      expect(result.error).toContain("release the Wave invoice claim");
    }
    expect(mocks.invoiceCreate).not.toHaveBeenCalled();
    const releases = updates.filter(
      (u) => u.where != null && u.data?.waveInvoiceId === ""
    );
    expect(releases).toHaveLength(0);
  });
});

describe("releaseWaveInvoiceClaim operator escape hatch", () => {
  it("releases the claim only after Wave confirms the invoice is absent", async () => {
    enableWave();
    const { payload, updates } = makePayload([
      fakeOrder({
        waveInvoiceId: "__wave_invoice_claim__",
        waveInvoiceNumber: "GEM-Invoice-0527",
        waveInvoiceClaimedAt: new Date(
          Date.now() - 30 * 60 * 1000
        ).toISOString(),
      }),
    ]);
    mocks.getPayload.mockResolvedValue(payload);
    mocks.listAllInvoiceEntries.mockResolvedValue({
      skipped: false,
      ok: true,
      data: [],
    });

    const result = await releaseWaveInvoiceClaim(7);

    expect(result).toEqual({
      ok: true,
      released: true,
      releasedNumber: "GEM-Invoice-0527",
    });
    expect(mocks.listAllInvoiceEntries).toHaveBeenCalledTimes(1);
    const releases = updates.filter(
      (u) => u.where != null && u.data?.waveInvoiceId === ""
    );
    expect(releases).toHaveLength(1);
    expect(releases[0].data).toMatchObject({
      waveInvoiceId: "",
      waveInvoiceNumber: "",
      waveInvoiceNumberClaim: null,
      waveInvoiceClaimedAt: null,
    });
  });

  it("refuses to release while the order's invoice exists and adopts it instead", async () => {
    enableWave();
    const { payload, updates } = makePayload([
      fakeOrder({
        waveInvoiceId: "__wave_invoice_claim__",
        waveInvoiceNumber: "GEM-Invoice-0527",
        waveInvoiceClaimedAt: "2026-01-02T03:04:05.000Z",
      }),
    ]);
    mocks.getPayload.mockResolvedValue(payload);
    mocks.listAllInvoiceEntries.mockResolvedValue({
      skipped: false,
      ok: true,
      data: [
        {
          id: "wave-inv-1",
          invoiceNumber: "GEM-Invoice-0527",
          poNumber: "GEM-1530",
        },
      ],
    });

    const result = await releaseWaveInvoiceClaim(7);

    expect(result).toMatchObject({
      ok: false,
      error: expect.stringContaining("already exists"),
    });
    const releases = updates.filter(
      (u) => u.where != null && u.data?.waveInvoiceId === ""
    );
    expect(releases).toHaveLength(0);
    const adoption = updates.find(
      (u) => u.id === 7 && u.data?.waveInvoiceId === "wave-inv-1"
    );
    expect(adoption?.data).toMatchObject({
      waveInvoiceNumber: "GEM-Invoice-0527",
      waveInvoiceNumberClaim: "GEM-Invoice-0527",
    });
  });

  it("refuses to release while the claim is still inside the in-flight grace window", async () => {
    enableWave();
    const { payload, updates } = makePayload([
      fakeOrder({
        waveInvoiceId: "__wave_invoice_claim__",
        waveInvoiceNumber: "GEM-Invoice-0527",
        waveInvoiceClaimedAt: new Date().toISOString(),
      }),
    ]);
    mocks.getPayload.mockResolvedValue(payload);
    mocks.listAllInvoiceEntries.mockResolvedValue({
      skipped: false,
      ok: true,
      data: [],
    });

    const result = await releaseWaveInvoiceClaim(7);

    expect(result).toMatchObject({
      ok: false,
      error: expect.stringContaining("grace period"),
    });
    const releases = updates.filter(
      (u) => u.where != null && u.data?.waveInvoiceId === ""
    );
    expect(releases).toHaveLength(0);
  });

  it("allows release once the grace window has elapsed and Wave shows the number absent", async () => {
    enableWave();
    const { payload, updates } = makePayload([
      fakeOrder({
        waveInvoiceId: "__wave_invoice_claim__",
        waveInvoiceNumber: "GEM-Invoice-0527",
        waveInvoiceClaimedAt: new Date(
          Date.now() - 10 * 60 * 1000 - 1000
        ).toISOString(),
      }),
    ]);
    mocks.getPayload.mockResolvedValue(payload);
    mocks.listAllInvoiceEntries.mockResolvedValue({
      skipped: false,
      ok: true,
      data: [],
    });

    const result = await releaseWaveInvoiceClaim(7);

    expect(result).toEqual({
      ok: true,
      released: true,
      releasedNumber: "GEM-Invoice-0527",
    });
    const releases = updates.filter(
      (u) => u.where != null && u.data?.waveInvoiceId === ""
    );
    expect(releases).toHaveLength(1);
  });

  it("keeps the claim when Wave's invoice list cannot be read", async () => {
    enableWave();
    const { payload, updates } = makePayload([
      fakeOrder({
        waveInvoiceId: "__wave_invoice_claim__",
        waveInvoiceNumber: "GEM-Invoice-0527",
        waveInvoiceClaimedAt: "2026-01-02T03:04:05.000Z",
      }),
    ]);
    mocks.getPayload.mockResolvedValue(payload);
    mocks.listAllInvoiceEntries.mockResolvedValue({
      skipped: false,
      ok: false,
      error: new Error("Wave API unavailable"),
    });

    const result = await releaseWaveInvoiceClaim(7);

    expect(result).toEqual({ ok: false, error: "Wave API unavailable" });
    const releases = updates.filter(
      (u) => u.where != null && u.data?.waveInvoiceId === ""
    );
    expect(releases).toHaveLength(0);
  });

  it("refuses when the order has no pending claim", async () => {
    enableWave();
    const { payload, updates } = makePayload([
      fakeOrder({ waveInvoiceId: "wave-inv-1" }),
    ]);
    mocks.getPayload.mockResolvedValue(payload);

    const result = await releaseWaveInvoiceClaim(7);

    expect(result).toMatchObject({
      ok: false,
      error: expect.stringContaining("no pending Wave invoice claim"),
    });
    expect(updates).toHaveLength(0);
  });
});

describe("recordWavePaymentForOrder idempotency", () => {
  const PAID_ORDER = fakeOrder({
    paymentStatus: "paid",
    waveInvoiceId: "wave-inv-1",
    paidAt: "2026-01-02T00:00:00.000Z",
  });

  it("does not double-record when the local persist fails after Wave accepted", async () => {
    enableWave();
    mocks.invoicePaymentCreateManual.mockResolvedValue({
      skipped: false,
      ok: true,
      data: {
        invoicePaymentCreateManual: {
          didSucceed: true,
          inputErrors: [],
          invoicePayment: { id: "payment-1" },
        },
      },
    });
    // The lost attempt actually recorded it: the invoice is now PAID.
    mocks.getInvoice.mockResolvedValue({
      skipped: false,
      ok: true,
      data: { invoice: { id: "wave-inv-1", status: "PAID" } },
    });

    let byIdPersistCount = 0;
    const { payload } = makePayload(
      [
        PAID_ORDER,
        fakeOrder({ ...PAID_ORDER, wavePaymentId: "__wave_payment_intent__" }),
      ],
      {
        onUpdateById: (args) => {
          byIdPersistCount += 1;
          // First attempt: the persist of wavePaymentId/recordedAt fails.
          if (
            byIdPersistCount === 1 &&
            args.data?.wavePaymentRecordedAt != null
          ) {
            throw new Error("db down");
          }
          return { ...PAID_ORDER, ...args.data } as Order;
        },
      }
    );
    mocks.getPayload.mockResolvedValue(payload);

    const first = await recordWavePaymentForOrder(7);
    expect(first.ok).toBe(false);

    const second = await recordWavePaymentForOrder(7);
    expect(second).toMatchObject({ ok: true, alreadyRecorded: true });

    // The Wave payment was recorded exactly once across both attempts.
    expect(mocks.invoicePaymentCreateManual).toHaveBeenCalledTimes(1);
    // The retry reconciled by reading the now-paid invoice.
    expect(mocks.getInvoice).toHaveBeenCalledTimes(1);
  });

  it("keeps the intent on a lost Wave response and reconciles instead of re-recording", async () => {
    enableWave();
    mocks.invoicePaymentCreateManual.mockResolvedValue({
      skipped: false,
      ok: false,
      error: new Error("request timed out"),
    });
    mocks.getInvoice.mockResolvedValue({
      skipped: false,
      ok: true,
      data: { invoice: { id: "wave-inv-1", status: "PAID" } },
    });

    const { payload, updates } = makePayload([
      PAID_ORDER,
      fakeOrder({ ...PAID_ORDER, wavePaymentId: "__wave_payment_intent__" }),
    ]);
    mocks.getPayload.mockResolvedValue(payload);

    const first = await recordWavePaymentForOrder(7);
    expect(first.ok).toBe(false);

    const second = await recordWavePaymentForOrder(7);
    expect(second).toMatchObject({ ok: true, alreadyRecorded: true });

    expect(mocks.invoicePaymentCreateManual).toHaveBeenCalledTimes(1);
    expect(mocks.getInvoice).toHaveBeenCalledTimes(1);
    const clears = updates.filter(
      (u) => u.where != null && u.data?.wavePaymentId === ""
    );
    expect(clears).toHaveLength(0);
  });

  it("reconciles against the captured attempted amount when the order total changes after a lost response", async () => {
    enableWave();
    mocks.invoicePaymentCreateManual.mockResolvedValue({
      skipped: false,
      ok: false,
      error: new Error("request timed out"),
    });
    mocks.getInvoice.mockResolvedValue({
      skipped: false,
      ok: true,
      data: {
        invoice: {
          id: "wave-inv-1",
          status: "PARTIAL",
          amountPaid: { value: "113.00" },
        },
      },
    });

    const { payload, updates } = makePayload([
      PAID_ORDER,
      fakeOrder({
        ...PAID_ORDER,
        wavePaymentId: "__wave_payment_intent__",
        wavePaymentAttemptedAmount: 113,
        totals: { subtotal: 115, tax: 15, shipping: 0, total: 130 },
      }),
    ]);
    mocks.getPayload.mockResolvedValue(payload);

    const first = await recordWavePaymentForOrder(7);
    expect(first.ok).toBe(false);
    const claim = updates.find(
      (u) => u.where != null && u.data?.wavePaymentId === "__wave_payment_intent__"
    );
    expect(claim?.data?.wavePaymentAttemptedAmount).toBe(113);

    const second = await recordWavePaymentForOrder(7);
    expect(second).toMatchObject({ ok: true, alreadyRecorded: true });
    expect(mocks.invoicePaymentCreateManual).toHaveBeenCalledTimes(1);
  });

  it("recognizes a lost response as recorded when amountPaid under-fills the invoice total", async () => {
    enableWave();
    mocks.invoicePaymentCreateManual.mockResolvedValue({
      skipped: false,
      ok: false,
      error: new Error("request timed out"),
    });
    // The lost attempt recorded the order total (113.00), but Wave's invoice
    // total is 113.01 due to per-line tax rounding, leaving it PARTIAL.
    mocks.getInvoice.mockResolvedValue({
      skipped: false,
      ok: true,
      data: {
        invoice: {
          id: "wave-inv-1",
          status: "PARTIAL",
          amountPaid: { value: "113.00" },
          amountDue: { value: "0.01" },
        },
      },
    });

    const { payload, updates } = makePayload([
      PAID_ORDER,
      fakeOrder({ ...PAID_ORDER, wavePaymentId: "__wave_payment_intent__" }),
    ]);
    mocks.getPayload.mockResolvedValue(payload);

    const first = await recordWavePaymentForOrder(7);
    expect(first.ok).toBe(false);

    const second = await recordWavePaymentForOrder(7);
    expect(second).toMatchObject({ ok: true, alreadyRecorded: true });

    expect(mocks.invoicePaymentCreateManual).toHaveBeenCalledTimes(1);
    const clears = updates.filter(
      (u) => u.where != null && u.data?.wavePaymentId === ""
    );
    expect(clears).toHaveLength(0);
  });

  it("treats a stuck invoice claim as no invoice and never records a payment", async () => {
    enableWave();
    const { payload, updates } = makePayload([
      fakeOrder({
        ...PAID_ORDER,
        waveInvoiceId: "__wave_invoice_claim__",
        waveInvoiceNumber: "GEM-Invoice-0527",
      }),
    ]);
    mocks.getPayload.mockResolvedValue(payload);

    const result = await recordWavePaymentForOrder(7);

    expect(result).toEqual({
      ok: false,
      error: "the order has no Wave invoice to record a payment on",
    });
    expect(mocks.invoicePaymentCreateManual).not.toHaveBeenCalled();
    expect(mocks.getInvoice).not.toHaveBeenCalled();
    const claims = updates.filter(
      (u) =>
        u.where != null && u.data?.wavePaymentId === "__wave_payment_intent__"
    );
    expect(claims).toHaveLength(0);
  });
});
