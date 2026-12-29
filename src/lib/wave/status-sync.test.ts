import type { Order } from "@/payload-types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getPayload: vi.fn(),
  getInvoice: vi.fn(),
}));

vi.mock("payload", async (importOriginal) => {
  const actual = await importOriginal<typeof import("payload")>();
  return { ...actual, getPayload: mocks.getPayload };
});

vi.mock("./queries", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./queries")>();
  return { ...actual, getInvoice: mocks.getInvoice };
});

import {
  MAX_WAVE_STATUS_SWEEP_ORDERS,
  SWEEPABLE_INVOICE_STATUSES,
  sweepWaveInvoiceStatuses,
  syncWaveInvoiceStatusForOrder,
} from "./service";

function fakeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: 7,
    orderNumber: "GEM-1530",
    client: 42,
    channel: "site",
    jobStatus: "paid",
    invoiceStatus: "none",
    items: [],
    paymentStatus: "unpaid",
    updatedAt: "2026-01-01T00:00:00.000Z",
    createdAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  } as Order;
}

type FindArgs = { limit?: number; where?: unknown };

function makePayload(order: Order | null, docs: Order[] = []) {
  const updates: Array<{ id?: unknown; data: Record<string, unknown> }> = [];
  const payload = {
    findByID: vi.fn(async () => order),
    findGlobal: vi.fn(async () => ({ businessId: "biz-1" })),
    find: vi.fn(async (_args: FindArgs) => ({ docs })),
    update: vi.fn(
      async (args: { id?: unknown; data: Record<string, unknown> }) => {
        updates.push(args);
        return { ...(order ?? fakeOrder()), ...args.data } as Order;
      }
    ),
  };
  return { payload, updates };
}

function invoiceResult(overrides: Record<string, unknown> = {}) {
  return {
    skipped: false,
    ok: true,
    data: {
      invoice: {
        id: "inv-1",
        invoiceNumber: "GEM-Invoice-0001",
        status: "SENT",
        viewUrl: "https://wave.example/view",
        pdfUrl: "https://wave.example/pdf",
        ...overrides,
      },
    },
  };
}

function enableWave() {
  vi.stubEnv("WAVE_INVOICING_ENABLED", "true");
  vi.stubEnv("WAVE_ACCESS_TOKEN", "test-token");
  vi.stubEnv("WAVE_BUSINESS_ID", "biz-env");
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("syncWaveInvoiceStatusForOrder", () => {
  it("returns an error when the order does not exist", async () => {
    const { payload } = makePayload(null);
    mocks.getPayload.mockResolvedValue(payload);

    const result = await syncWaveInvoiceStatusForOrder(7);

    expect(result).toEqual({ ok: false, error: "order not found" });
    expect(mocks.getInvoice).not.toHaveBeenCalled();
  });

  it("no-ops with a reason when the order has no waveInvoiceId", async () => {
    enableWave();
    const { payload } = makePayload(fakeOrder({ invoiceStatus: "none" }));
    mocks.getPayload.mockResolvedValue(payload);

    const result = await syncWaveInvoiceStatusForOrder(7);

    expect(result).toMatchObject({
      ok: true,
      changed: false,
      invoiceStatus: "none",
    });
    if (!result.ok) return;
    expect(result.reason).toContain("no Wave invoice");
    expect(mocks.getInvoice).not.toHaveBeenCalled();
    expect(payload.update).not.toHaveBeenCalled();
  });

  it("no-ops when Wave is not enabled", async () => {
    const { payload } = makePayload(
      fakeOrder({ waveInvoiceId: "inv-1", invoiceStatus: "SENT" })
    );
    mocks.getPayload.mockResolvedValue(payload);

    const result = await syncWaveInvoiceStatusForOrder(7);

    expect(result).toMatchObject({
      ok: true,
      changed: false,
      invoiceStatus: "SENT",
    });
    if (!result.ok) return;
    expect(result.reason).toContain("WAVE_INVOICING_ENABLED");
    expect(mocks.getInvoice).not.toHaveBeenCalled();
    expect(payload.update).not.toHaveBeenCalled();
  });

  it("no-ops when Wave is not configured (missing token)", async () => {
    vi.stubEnv("WAVE_INVOICING_ENABLED", "true");
    vi.stubEnv("WAVE_ACCESS_TOKEN", "");
    const { payload } = makePayload(
      fakeOrder({ waveInvoiceId: "inv-1", invoiceStatus: "SENT" })
    );
    mocks.getPayload.mockResolvedValue(payload);

    const result = await syncWaveInvoiceStatusForOrder(7);

    expect(result).toMatchObject({ ok: true, changed: false });
    expect(mocks.getInvoice).not.toHaveBeenCalled();
  });

  it("writes the mapped status and refreshed links when they changed", async () => {
    enableWave();
    const { payload, updates } = makePayload(
      fakeOrder({
        waveInvoiceId: "inv-1",
        waveInvoiceNumber: "GEM-Invoice-0001",
        waveInvoiceUrl: "https://wave.example/old-view",
        wavePdfUrl: "https://wave.example/old-pdf",
        invoiceStatus: "SENT",
      })
    );
    mocks.getPayload.mockResolvedValue(payload);
    mocks.getInvoice.mockResolvedValue(invoiceResult({ status: "PAID" }));

    const result = await syncWaveInvoiceStatusForOrder(7);

    expect(result).toEqual({
      ok: true,
      invoiceStatus: "PAID",
      changed: true,
      reason: null,
    });
    expect(mocks.getInvoice).toHaveBeenCalledWith("biz-1", "inv-1");
    expect(updates).toHaveLength(1);
    expect(updates[0].data).toMatchObject({
      invoiceStatus: "PAID",
      waveInvoiceUrl: "https://wave.example/view",
      wavePdfUrl: "https://wave.example/pdf",
    });
    expect(typeof updates[0].data.waveStatusSyncedAt).toBe("string");
  });

  it("still advances the sweep cursor when Wave matches the stored values", async () => {
    enableWave();
    const { payload, updates } = makePayload(
      fakeOrder({
        waveInvoiceId: "inv-1",
        waveInvoiceNumber: "GEM-Invoice-0001",
        waveInvoiceUrl: "https://wave.example/view",
        wavePdfUrl: "https://wave.example/pdf",
        invoiceStatus: "SENT",
      })
    );
    mocks.getPayload.mockResolvedValue(payload);
    mocks.getInvoice.mockResolvedValue(invoiceResult({ status: "SENT" }));

    const result = await syncWaveInvoiceStatusForOrder(7);

    expect(result).toEqual({
      ok: true,
      invoiceStatus: "SENT",
      changed: false,
      reason: null,
    });
    expect(payload.update).toHaveBeenCalledTimes(1);
    expect(updates[0].data).not.toHaveProperty("invoiceStatus");
    expect(typeof updates[0].data.waveStatusSyncedAt).toBe("string");
  });

  it("fills a missing invoice number but never overwrites a stored one", async () => {
    enableWave();
    const { payload, updates } = makePayload(
      fakeOrder({
        waveInvoiceId: "inv-1",
        waveInvoiceNumber: "",
        waveInvoiceUrl: "https://wave.example/view",
        wavePdfUrl: "https://wave.example/pdf",
        invoiceStatus: "SENT",
      })
    );
    mocks.getPayload.mockResolvedValue(payload);
    mocks.getInvoice.mockResolvedValue(invoiceResult());

    const result = await syncWaveInvoiceStatusForOrder(7);

    expect(result).toMatchObject({ ok: true, changed: true });
    expect(updates[0].data).toMatchObject({
      waveInvoiceNumber: "GEM-Invoice-0001",
    });
  });

  it("returns an error result instead of throwing on a Wave error", async () => {
    enableWave();
    const { payload } = makePayload(
      fakeOrder({ waveInvoiceId: "inv-1", invoiceStatus: "SENT" })
    );
    mocks.getPayload.mockResolvedValue(payload);
    mocks.getInvoice.mockResolvedValue({
      skipped: false,
      ok: false,
      error: new Error("Wave API returned HTTP 500"),
    });

    const result = await syncWaveInvoiceStatusForOrder(7);

    expect(result).toEqual({
      ok: false,
      error: "Wave API returned HTTP 500",
    });
    expect(payload.update).not.toHaveBeenCalled();
  });

  it("returns an error result when getPayload itself rejects", async () => {
    mocks.getPayload.mockRejectedValue(new Error("db down"));

    const result = await syncWaveInvoiceStatusForOrder(7);

    expect(result).toEqual({ ok: false, error: "db down" });
  });
});

describe("sweepWaveInvoiceStatuses", () => {
  it("is inactive (no query, no Wave call) when Wave is switched off", async () => {
    const { payload } = makePayload(fakeOrder());
    mocks.getPayload.mockResolvedValue(payload);

    const result = await sweepWaveInvoiceStatuses();

    expect(result).toEqual({ active: false });
    expect(payload.find).not.toHaveBeenCalled();
    expect(mocks.getInvoice).not.toHaveBeenCalled();
  });

  it("queries a bounded batch of non-terminal open orders", async () => {
    enableWave();
    const { payload } = makePayload(fakeOrder(), []);
    mocks.getPayload.mockResolvedValue(payload);

    const result = await sweepWaveInvoiceStatuses();

    expect(result).toEqual({ active: true, checked: 0, updated: 0, errors: 0 });
    expect(payload.find).toHaveBeenCalledTimes(1);
    const args = payload.find.mock.calls[0]?.[0];
    expect(args?.limit).toBe(MAX_WAVE_STATUS_SWEEP_ORDERS);
    expect(args?.where).toEqual({
      and: [
        { waveInvoiceId: { exists: true } },
        { waveInvoiceId: { not_equals: "__wave_invoice_claim__" } },
        { invoiceStatus: { in: [...SWEEPABLE_INVOICE_STATUSES] } },
      ],
    });
    expect(SWEEPABLE_INVOICE_STATUSES).not.toContain("PAID");
    expect(SWEEPABLE_INVOICE_STATUSES).not.toContain("OVERPAID");
  });

  it("counts updates and tolerates per-order errors without aborting", async () => {
    enableWave();
    const docs = [
      fakeOrder({ id: 1, waveInvoiceId: "inv-1", invoiceStatus: "SENT" }),
      fakeOrder({ id: 2, waveInvoiceId: "inv-2", invoiceStatus: "VIEWED" }),
      fakeOrder({
        id: 3,
        waveInvoiceId: "inv-3",
        waveInvoiceNumber: "GEM-Invoice-0001",
        waveInvoiceUrl: "https://wave.example/view",
        wavePdfUrl: "https://wave.example/pdf",
        invoiceStatus: "OVERDUE",
      }),
    ];
    const { payload } = makePayload(null, docs);
    mocks.getPayload.mockResolvedValue(payload);
    mocks.getInvoice.mockImplementation(
      async (_businessId: string, id: string) => {
        if (id === "inv-1") return invoiceResult({ status: "PAID" });
        if (id === "inv-2") {
          return { skipped: false, ok: false, error: new Error("wave down") };
        }
        return invoiceResult({ status: "OVERDUE" });
      }
    );

    const result = await sweepWaveInvoiceStatuses();

    expect(result).toEqual({ active: true, checked: 3, updated: 1, errors: 1 });
    expect(mocks.getInvoice).toHaveBeenCalledTimes(3);
    expect(payload.update).toHaveBeenCalledTimes(2);
  });

  it("caps the requested limit when a smaller one is passed", async () => {
    enableWave();
    const { payload } = makePayload(null, []);
    mocks.getPayload.mockResolvedValue(payload);

    await sweepWaveInvoiceStatuses(5);

    expect(payload.find.mock.calls[0]?.[0]?.limit).toBe(5);
  });
});
