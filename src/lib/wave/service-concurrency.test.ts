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
  WAVE_PAYMENT_INTENT_GRACE_MS,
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

type PoolQueryRecord = {
  sql: string;
  params: unknown[];
  changed: boolean;
};

const UNIQUE_CLAIM_VIOLATION = Object.assign(
  new Error(
    'duplicate key value violates unique constraint "orders_wave_invoice_number_claim_idx"'
  ),
  { code: "23505" }
);

function matchesWhere(row: Record<string, unknown>, where: unknown): boolean {
  if (!where || typeof where !== "object") return false;
  const clause = where as Record<string, unknown>;
  if (Array.isArray(clause.and)) {
    return (clause.and as unknown[]).every((entry) => matchesWhere(row, entry));
  }
  if (Array.isArray(clause.or)) {
    return (clause.or as unknown[]).some((entry) => matchesWhere(row, entry));
  }
  return Object.entries(clause).every(([field, condition]) => {
    if (!condition || typeof condition !== "object") return false;
    const check = condition as Record<string, unknown>;
    const value = row[field];
    if ("exists" in check) {
      const present = value !== undefined && value !== null;
      return check.exists ? present : !present;
    }
    if ("equals" in check) return value === check.equals;
    return false;
  });
}

/**
 * A fake Payload over an in-memory `orders` table. The slot writes the service
 * issues are conditional SQL statements evaluated against a row in one step
 * (like Postgres), so two concurrent callers cannot both win the same slot.
 * `update({ where })` still models Payload's read-then-write split (a SELECT
 * followed by an unconditional write with a gap in between) so a regression to
 * that primitive is provable.
 */
function makePayload(
  orderQueue: Order[],
  options: {
    claimWins?: boolean;
    rows?: Map<string, Partial<Order>>;
    readFromStore?: boolean;
    onUpdateById?: (args: UpdateArgs) => Order | Promise<Order>;
    onPoolQuery?: (record: PoolQueryRecord) => void | Promise<void>;
  } = {}
) {
  const updates: UpdateArgs[] = [];
  const byIdCalls: UpdateArgs[] = [];
  const poolQueries: PoolQueryRecord[] = [];
  const queue = [...orderQueue];
  const rows = options.rows ?? new Map<string, Partial<Order>>();

  const rowFor = (id: unknown): Partial<Order> => {
    const key = String(id);
    let row = rows.get(key);
    if (!row) {
      row = {};
      rows.set(key, row);
    }
    return row;
  };

  const claimNumberTaken = (number: unknown, exceptKey: string): boolean => {
    for (const [key, row] of rows.entries()) {
      if (key === exceptKey) continue;
      if (row.waveInvoiceNumberClaim === number) return true;
    }
    return false;
  };

  const claimAllowed = () => options.claimWins !== false;

  const applyStatement = (
    sql: string,
    params: unknown[]
  ): "changed" | "unchanged" => {
    const key = String(params[0]);
    const row = rowFor(key);
    if (sql.includes(`SET "wave_invoice_id" = ''`)) {
      if (row.waveInvoiceId !== params[1]) return "unchanged";
      Object.assign(row, {
        waveInvoiceId: "",
        waveInvoiceNumber: "",
        waveInvoiceNumberClaim: null,
        waveInvoiceClaimedAt: null,
      });
      return "changed";
    }
    if (sql.includes(`SET "wave_payment_id" = ''`)) {
      if (row.wavePaymentId !== params[1]) return "unchanged";
      Object.assign(row, {
        wavePaymentId: "",
        wavePaymentAttemptedAmount: 0,
        wavePaymentClaimedAt: null,
      });
      return "changed";
    }
    if (sql.includes('"wave_payment_attempted_amount" = $')) {
      if (!claimAllowed()) return "unchanged";
      if (row.wavePaymentId != null && row.wavePaymentId !== "") {
        return "unchanged";
      }
      Object.assign(row, {
        wavePaymentId: params[1],
        wavePaymentAttemptedAmount: params[2],
        wavePaymentClaimedAt: params[3],
      });
      return "changed";
    }
    if (sql.includes(`"wave_invoice_number_claim" = $`)) {
      const unclaimed = sql.includes(`"wave_invoice_id" IS NULL`);
      const invoiceNumber = unclaimed ? params[2] : params[1];
      const holdsSlot = unclaimed
        ? row.waveInvoiceId == null || row.waveInvoiceId === ""
        : row.waveInvoiceId === params[3];
      if (!(claimAllowed() && holdsSlot)) return "unchanged";
      if (claimNumberTaken(invoiceNumber, key)) throw UNIQUE_CLAIM_VIOLATION;
      // Params mirror the SQL placeholders:
      //   unclaimed: [id, sentinel, invoiceNumber, claimedAt]
      //   claimed:   [id, invoiceNumber, claimedAt, sentinel]
      Object.assign(
        row,
        unclaimed
          ? {
              waveInvoiceId: params[1],
              waveInvoiceNumber: params[2],
              waveInvoiceNumberClaim: params[2],
              waveInvoiceClaimedAt: params[3],
            }
          : {
              waveInvoiceNumber: params[1],
              waveInvoiceNumberClaim: params[1],
              waveInvoiceClaimedAt: params[2],
            }
      );
      return "changed";
    }
    throw new Error(`unhandled slot statement: ${sql}`);
  };

  const pool = {
    connect: async () => ({
      query: async (sql: string, params: unknown[] = []) => {
        const record: PoolQueryRecord = { sql, params, changed: false };
        poolQueries.push(record);
        if (options.onPoolQuery) await options.onPoolQuery(record);
        const outcome = applyStatement(sql, params);
        record.changed = outcome === "changed";
        const resultRows = record.changed ? [{ id: params[0] }] : [];
        return { rows: resultRows, rowCount: resultRows.length };
      },
      release: () => {},
    }),
  };

  const payload = {
    db: { pool },
    findByID: vi.fn(
      async ({ collection, id }: { collection: string; id?: unknown }) => {
        if (collection === "orders") {
          if (options.readFromStore) {
            const row = rows.get(String(id));
            return row ? ({ ...fakeOrder(), ...row } as Order) : null;
          }
          const next = queue.shift();
          if (!next) throw new Error("no order left in the queue");
          if (!rows.has(String(next.id)))
            rows.set(String(next.id), { ...next });
          return next;
        }
        if (collection === "clients") {
          return { id: 42, name: "Amina", email: "amina@example.com" };
        }
        return null;
      }
    ),
    findGlobal: vi.fn(async () => SETTINGS),
    find: vi.fn(async () => ({ docs: [{ id: 1, name: "Print order" }] })),
    update: vi.fn(async (args: UpdateArgs) => {
      updates.push(args);
      if (args.where) {
        const matched = [...rows.entries()]
          .filter(([, row]) =>
            matchesWhere(row as Record<string, unknown>, args.where)
          )
          .map(([key]) => key);
        await Promise.resolve();
        const docs = matched.map((key) =>
          Object.assign(rowFor(key), args.data)
        );
        return { docs, errors: [] };
      }
      byIdCalls.push(args);
      if (options.onUpdateById) {
        const result = await options.onUpdateById(args);
        Object.assign(rowFor(args.id), args.data);
        return result;
      }
      Object.assign(rowFor(args.id), args.data);
      return { ...(queue[0] ?? fakeOrder()), ...args.data } as Order;
    }),
  };

  return { payload, updates, byIdCalls, poolQueries, rows };
}

function claimNumbersFrom(queries: PoolQueryRecord[]): unknown[] {
  return queries
    .filter((q) => q.sql.includes('"wave_invoice_number_claim" = $'))
    .map((q) =>
      q.sql.includes('"wave_invoice_id" IS NULL') ? q.params[2] : q.params[1]
    );
}

function invoiceReleases(queries: PoolQueryRecord[]): PoolQueryRecord[] {
  return queries.filter((q) => q.sql.includes(`SET "wave_invoice_id" = ''`));
}

function paymentClaims(queries: PoolQueryRecord[]): PoolQueryRecord[] {
  return queries.filter((q) =>
    q.sql.includes('"wave_payment_attempted_amount" = $')
  );
}

function paymentClears(queries: PoolQueryRecord[]): PoolQueryRecord[] {
  return queries.filter((q) => q.sql.includes(`SET "wave_payment_id" = ''`));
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
    const { payload, poolQueries } = makePayload([fakeOrder()]);
    mocks.getPayload.mockResolvedValue(payload);

    const result = await createWaveInvoiceForOrder(7);

    expect(result).toMatchObject({
      ok: true,
      alreadyInvoiced: false,
      invoiceId: "wave-inv-1",
      invoiceNumber: "GEM-Invoice-0527",
    });
    expect(mocks.invoiceCreate).toHaveBeenCalledTimes(1);

    const claim = poolQueries.find((q) =>
      q.sql.includes('SET "wave_invoice_id" = $2')
    );
    expect(claim?.params).toEqual([
      7,
      "__wave_invoice_claim__",
      "GEM-Invoice-0527",
      expect.any(String),
    ]);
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
    const { payload, poolQueries } = makePayload([fakeOrder()]);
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
    const claimNumberUpdates = claimNumbersFrom(poolQueries);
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

    const { payload, poolQueries } = makePayload([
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
    expect(invoiceReleases(poolQueries)).toHaveLength(0);
  });

  it("reserves the next number when another order already holds the candidate", async () => {
    enableWave();
    const rows = new Map<string, Partial<Order>>([
      ["99", { id: 99, waveInvoiceNumberClaim: "GEM-Invoice-0527" }],
      ["7", fakeOrder()],
    ]);
    const { payload, poolQueries } = makePayload([fakeOrder()], { rows });
    mocks.getPayload.mockResolvedValue(payload);

    const result = await createWaveInvoiceForOrder(7);

    expect(result).toMatchObject({ ok: true });
    expect(mocks.invoiceCreate).toHaveBeenCalledTimes(1);
    expect(mocks.invoiceCreate.mock.calls[0][0].invoiceNumber).toBe(
      "GEM-Invoice-0528"
    );
    expect(claimNumbersFrom(poolQueries)).toEqual([
      "GEM-Invoice-0527",
      "GEM-Invoice-0528",
    ]);
  });

  it("releases a stale claim when the invoice number belongs to another order", async () => {
    enableWave();
    const { payload, poolQueries } = makePayload([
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
    const releases = invoiceReleases(poolQueries);
    expect(releases).toHaveLength(1);
    expect(releases[0].sql).toContain('"wave_invoice_number_claim" = NULL');
  });

  it("keeps a stuck claim when the invoice number is not yet visible in Wave", async () => {
    enableWave();
    const { payload, poolQueries } = makePayload([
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
    expect(invoiceReleases(poolQueries)).toHaveLength(0);
  });

  it("serializes two concurrent invoice creations for the same order", async () => {
    enableWave();
    mocks.listAllInvoiceEntries.mockResolvedValue({
      skipped: false,
      ok: true,
      data: [],
    });
    const rows = new Map<string, Partial<Order>>([["7", { ...fakeOrder() }]]);
    let arrived = 0;
    let openGate: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      openGate = resolve;
    });
    const { payload, poolQueries } = makePayload([], {
      readFromStore: true,
      rows,
      onPoolQuery: async (record) => {
        if (!record.sql.includes('"wave_invoice_number_claim" = $')) return;
        arrived += 1;
        if (arrived === 2) openGate();
        await gate;
      },
    });
    mocks.getPayload.mockResolvedValue(payload);

    const results = await Promise.all([
      createWaveInvoiceForOrder(7),
      createWaveInvoiceForOrder(7),
    ]);

    expect(mocks.invoiceCreate).toHaveBeenCalledTimes(1);
    expect(
      poolQueries.filter((q) =>
        q.sql.includes('"wave_invoice_number_claim" = $')
      )
    ).toHaveLength(2);
    expect(
      results.filter((result) => result.ok && !result.alreadyInvoiced)
    ).toHaveLength(1);
  });

  it("gives two nearby orders racing for the same candidate distinct invoice numbers", async () => {
    enableWave();
    // Wave's listing reflects only the already-created invoice, so both orders
    // derive the same candidate number "GEM-Invoice-0527" at the same moment.
    mocks.listRecentInvoiceNumbers.mockResolvedValue({
      skipped: false,
      ok: true,
      data: ["GEM-Invoice-0526"],
    });
    mocks.invoiceCreate.mockImplementation(async (input: unknown) => {
      const invoiceNumber = (input as { invoiceNumber: string }).invoiceNumber;
      return {
        skipped: false,
        ok: true,
        data: {
          invoiceCreate: {
            didSucceed: true,
            inputErrors: [],
            invoice: {
              id: `wave-inv-${invoiceNumber}`,
              invoiceNumber,
              status: "UNSAVED",
              viewUrl: null,
              pdfUrl: null,
            },
          },
        },
      };
    });

    const rows = new Map<string, Partial<Order>>([
      ["7", { ...fakeOrder() }],
      ["8", { ...fakeOrder({ id: 8, orderNumber: "GEM-1531" }) }],
    ]);
    let arrived = 0;
    let openGate: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      openGate = resolve;
    });
    const { payload, poolQueries } = makePayload([], {
      readFromStore: true,
      rows,
      onPoolQuery: async (record) => {
        if (!record.sql.includes('"wave_invoice_number_claim" = $')) return;
        arrived += 1;
        if (arrived === 2) openGate();
        await gate;
      },
    });
    mocks.getPayload.mockResolvedValue(payload);

    const results = await Promise.all([
      createWaveInvoiceForOrder(7),
      createWaveInvoiceForOrder(8),
    ]);

    expect(results.every((result) => result.ok)).toBe(true);
    const assignedNumbers = results
      .map((result) => (result.ok ? result.invoiceNumber : ""))
      .sort();
    expect(assignedNumbers).toEqual(["GEM-Invoice-0527", "GEM-Invoice-0528"]);
    const requestedNumbers = mocks.invoiceCreate.mock.calls
      .map((call) => (call[0] as { invoiceNumber: string }).invoiceNumber)
      .sort();
    expect(requestedNumbers).toEqual(["GEM-Invoice-0527", "GEM-Invoice-0528"]);
    // Both derived 0527; the unique reservation index rejected the loser and
    // it re-reserved the next number instead of creating a second 0527.
    expect(claimNumbersFrom(poolQueries)).toEqual([
      "GEM-Invoice-0527",
      "GEM-Invoice-0527",
      "GEM-Invoice-0528",
    ]);
  });
});

describe("releaseWaveInvoiceClaim operator escape hatch", () => {
  it("releases the claim only after Wave confirms the invoice is absent", async () => {
    enableWave();
    const { payload, poolQueries } = makePayload([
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
    const releases = invoiceReleases(poolQueries);
    expect(releases).toHaveLength(1);
    expect(releases[0].sql).toContain("\"wave_invoice_id\" = ''");
    expect(releases[0].sql).toContain('"wave_invoice_number_claim" = NULL');
    expect(releases[0].sql).toContain('"wave_invoice_claimed_at" = NULL');
  });

  it("refuses to release while the order's invoice exists and adopts it instead", async () => {
    enableWave();
    const { payload, updates, poolQueries } = makePayload([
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
    expect(invoiceReleases(poolQueries)).toHaveLength(0);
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
    const { payload, poolQueries } = makePayload([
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
    expect(invoiceReleases(poolQueries)).toHaveLength(0);
  });

  it("allows release once the grace window has elapsed and Wave shows the number absent", async () => {
    enableWave();
    const { payload, poolQueries } = makePayload([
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
    expect(invoiceReleases(poolQueries)).toHaveLength(1);
  });

  it("keeps the claim when Wave's invoice list cannot be read", async () => {
    enableWave();
    const { payload, poolQueries } = makePayload([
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
    expect(invoiceReleases(poolQueries)).toHaveLength(0);
  });

  it("refuses when the order has no pending claim", async () => {
    enableWave();
    const { payload, updates, poolQueries } = makePayload([
      fakeOrder({ waveInvoiceId: "wave-inv-1" }),
    ]);
    mocks.getPayload.mockResolvedValue(payload);

    const result = await releaseWaveInvoiceClaim(7);

    expect(result).toMatchObject({
      ok: false,
      error: expect.stringContaining("no pending Wave invoice claim"),
    });
    expect(updates).toHaveLength(0);
    expect(poolQueries).toHaveLength(0);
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

    const { payload, poolQueries } = makePayload([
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
    expect(paymentClears(poolQueries)).toHaveLength(0);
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

    const { payload, poolQueries } = makePayload([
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
    const claim = paymentClaims(poolQueries)[0];
    expect(claim?.params[2]).toBe(113);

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

    const { payload, poolQueries } = makePayload([
      PAID_ORDER,
      fakeOrder({ ...PAID_ORDER, wavePaymentId: "__wave_payment_intent__" }),
    ]);
    mocks.getPayload.mockResolvedValue(payload);

    const first = await recordWavePaymentForOrder(7);
    expect(first.ok).toBe(false);

    const second = await recordWavePaymentForOrder(7);
    expect(second).toMatchObject({ ok: true, alreadyRecorded: true });

    expect(mocks.invoicePaymentCreateManual).toHaveBeenCalledTimes(1);
    expect(paymentClears(poolQueries)).toHaveLength(0);
  });

  it("treats a stuck invoice claim as no invoice and never records a payment", async () => {
    enableWave();
    const { payload, poolQueries } = makePayload([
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
    expect(paymentClaims(poolQueries)).toHaveLength(0);
  });

  it("records a Wave payment once when two callers claim the same order concurrently", async () => {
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
    mocks.getInvoice.mockResolvedValue({
      skipped: false,
      ok: true,
      data: {
        invoice: {
          id: "wave-inv-1",
          status: "PAID",
          amountPaid: { value: "113.00" },
        },
      },
    });
    const rows = new Map<string, Partial<Order>>([["7", { ...PAID_ORDER }]]);
    let arrived = 0;
    let openGate: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      openGate = resolve;
    });
    const { payload, poolQueries } = makePayload([], {
      readFromStore: true,
      rows,
      onPoolQuery: async (record) => {
        if (!record.sql.includes('"wave_payment_attempted_amount" = $')) return;
        arrived += 1;
        if (arrived === 2) openGate();
        await gate;
      },
    });
    mocks.getPayload.mockResolvedValue(payload);

    const results = await Promise.all([
      recordWavePaymentForOrder(7),
      recordWavePaymentForOrder(7),
    ]);

    expect(paymentClaims(poolQueries)).toHaveLength(2);
    expect(mocks.invoicePaymentCreateManual).toHaveBeenCalledTimes(1);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(rows.get("7")?.wavePaymentId).toBe("payment-1");
  });

  it("keeps a fresh payment intent instead of clearing it while the payment is not visible", async () => {
    enableWave();
    mocks.getInvoice.mockResolvedValue({
      skipped: false,
      ok: true,
      data: {
        invoice: {
          id: "wave-inv-1",
          status: "UNPAID",
          amountPaid: { value: "0.00" },
        },
      },
    });
    const { payload, poolQueries } = makePayload([
      fakeOrder({
        ...PAID_ORDER,
        wavePaymentId: "__wave_payment_intent__",
        wavePaymentAttemptedAmount: 113,
        wavePaymentClaimedAt: new Date().toISOString(),
      }),
    ]);
    mocks.getPayload.mockResolvedValue(payload);

    const result = await recordWavePaymentForOrder(7);

    expect(result).toMatchObject({
      ok: false,
      error: expect.stringContaining("already in progress"),
    });
    expect(mocks.invoicePaymentCreateManual).not.toHaveBeenCalled();
    expect(paymentClears(poolQueries)).toHaveLength(0);
  });

  it("clears a stale payment intent after the grace window and records once", async () => {
    enableWave();
    mocks.getInvoice.mockResolvedValue({
      skipped: false,
      ok: true,
      data: {
        invoice: {
          id: "wave-inv-1",
          status: "UNPAID",
          amountPaid: { value: "0.00" },
        },
      },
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
    const { payload, poolQueries } = makePayload([
      fakeOrder({
        ...PAID_ORDER,
        wavePaymentId: "__wave_payment_intent__",
        wavePaymentAttemptedAmount: 113,
        wavePaymentClaimedAt: new Date(
          Date.now() - WAVE_PAYMENT_INTENT_GRACE_MS - 1000
        ).toISOString(),
      }),
    ]);
    mocks.getPayload.mockResolvedValue(payload);

    const result = await recordWavePaymentForOrder(7);

    expect(result).toMatchObject({ ok: true, alreadyRecorded: false });
    expect(paymentClears(poolQueries)).toHaveLength(1);
    expect(mocks.invoicePaymentCreateManual).toHaveBeenCalledTimes(1);
  });
});
