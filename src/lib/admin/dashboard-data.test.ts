// @vitest-environment node
import type { Payload, PayloadRequest } from "payload";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  RECENT_ORDERS_LIMIT,
  TREND_DAYS,
  loadDashboardData,
} from "./dashboard-data";
import { ATTENTION_BUCKETS } from "./dashboard-stats";

const NOW = new Date("2026-01-15T17:00:00.000Z");

type CountArgs = {
  collection: string;
  where?: Record<string, unknown>;
  overrideAccess?: boolean;
  req?: unknown;
};

type FindArgs = {
  collection: string;
  where?: Record<string, unknown>;
  sort?: string;
  limit?: number;
  depth?: number;
  pagination?: boolean;
  select?: Record<string, boolean>;
  overrideAccess?: boolean;
  req?: unknown;
};

type FindGlobalArgs = {
  slug: string;
  depth?: number;
  overrideAccess?: boolean;
  req?: unknown;
};

type CountResult = { totalDocs: number };
type FindResult = { docs: Record<string, unknown>[] };

const STATS_DOCS: Record<string, unknown>[] = [
  {
    id: 1,
    createdAt: "2026-01-15T14:00:00.000Z",
    paidAt: "2026-01-15T14:05:00.000Z",
    paymentStatus: "paid",
    channel: "site",
    jobStatus: "in_production",
    invoiceStatus: "none",
    totals: { total: 120 },
  },
  {
    id: 2,
    createdAt: "2025-12-26T15:00:00.000Z",
    paidAt: "2026-01-15T12:00:00.000Z",
    paymentStatus: "paid",
    channel: "manual",
    jobStatus: "paid",
    invoiceStatus: "none",
    totals: { total: 30 },
  },
];

const RECENT_DOCS: Record<string, unknown>[] = [
  {
    id: 101,
    orderNumber: "GEM-1101",
    client: { id: 7, name: "Acme Print Co" },
    channel: "site",
    jobStatus: "in_production",
    paymentStatus: "paid",
    invoiceStatus: "none",
    totals: { total: 240.5 },
    createdAt: "2026-01-15T14:00:00.000Z",
  },
  {
    id: 102,
    orderNumber: null,
    client: 9,
    channel: "manual",
    jobStatus: "quote",
    paymentStatus: "unpaid",
    invoiceStatus: "none",
    totals: {},
    createdAt: "2026-01-14T14:00:00.000Z",
  },
];

function createPayload() {
  const count = vi.fn(async (args: CountArgs): Promise<CountResult> => {
    if (args.collection === "orders") {
      const where = args.where as
        | { jobStatus?: { equals?: string } }
        | undefined;
      if (where?.jobStatus?.equals === "on_hold") return { totalDocs: 3 };
      return { totalDocs: 1 };
    }
    if (args.collection === "product-prices") return { totalDocs: 12 };
    if (args.collection === "pending-uploads") return { totalDocs: 4 };
    if (args.collection === "products") return { totalDocs: 25 };
    return { totalDocs: 0 };
  });

  const find = vi.fn(async (args: FindArgs): Promise<FindResult> => {
    if (args.collection !== "orders") return { docs: [] };
    if (args.sort === "-createdAt") return { docs: RECENT_DOCS };
    if (args.sort === "-waveStatusSyncedAt") {
      return {
        docs: [{ id: 1, waveStatusSyncedAt: "2026-01-15T10:00:00.000Z" }],
      };
    }
    return { docs: STATS_DOCS };
  });

  const findGlobal = vi.fn(async (_args: FindGlobalArgs) => ({
    priceRefreshDays: "1",
    lastPriceRefreshAt: "2026-01-15T06:00:00.000Z",
    priceRefreshCursor: null as string | null,
  }));

  const payload = { count, find, findGlobal } as unknown as Payload;
  return { payload, count, find, findGlobal };
}

let mocks: ReturnType<typeof createPayload>;
let req: PayloadRequest;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  mocks = createPayload();
  req = {
    user: { id: 1, collection: "users", role: "admin" },
  } as unknown as PayloadRequest;
});

afterEach(() => {
  vi.useRealTimers();
});

function countCalls(): CountArgs[] {
  return mocks.count.mock.calls.map((call) => call[0]);
}

function findCalls(): FindArgs[] {
  return mocks.find.mock.calls.map((call) => call[0]);
}

function findGlobalCalls(): FindGlobalArgs[] {
  return mocks.findGlobal.mock.calls.map((call) => call[0]);
}

describe("loadDashboardData access and plumbing", () => {
  it("passes overrideAccess: false and req on every read", async () => {
    const data = await loadDashboardData(mocks.payload, req);

    const counts = countCalls();
    expect(counts).toHaveLength(ATTENTION_BUCKETS.length + 3);
    for (const call of counts) {
      expect(call.overrideAccess).toBe(false);
      expect(call.req).toBe(req);
    }

    const finds = findCalls();
    expect(finds).toHaveLength(3);
    for (const call of finds) {
      expect(call.overrideAccess).toBe(false);
      expect(call.req).toBe(req);
    }

    const globals = findGlobalCalls();
    expect(globals).toHaveLength(1);
    expect(globals[0].slug).toBe("pricing");
    expect(globals[0].overrideAccess).toBe(false);
    expect(globals[0].req).toBe(req);

    expect(data.generatedAt).toBe(NOW.toISOString());
  });
});

describe("loadDashboardData attention counts", () => {
  it("counts every bucket and keeps them in queue order", async () => {
    const data = await loadDashboardData(mocks.payload, req);

    expect(data.attention.map((entry) => entry.bucket)).toEqual(
      ATTENTION_BUCKETS
    );
    expect(
      Object.fromEntries(
        data.attention.map((entry) => [entry.bucket.key, entry.count])
      )
    ).toEqual({
      interac_pending: 1,
      unpaid_quotes: 1,
      paid_not_in_production: 1,
      shipped_awaiting_delivery: 1,
      paid_no_wave_invoice: 1,
      wave_mismatch: 1,
      on_hold: 3,
      failed_payment: 1,
    });

    const ordersCounts = countCalls().filter(
      (call) => call.collection === "orders"
    );
    expect(ordersCounts).toHaveLength(ATTENTION_BUCKETS.length);
    for (const bucket of ATTENTION_BUCKETS) {
      expect(
        ordersCounts.some(
          (call) => JSON.stringify(call.where) === JSON.stringify(bucket.where)
        )
      ).toBe(true);
    }
  });

  it("marks only the failing bucket as null when one count rejects", async () => {
    const base = mocks.count.getMockImplementation();
    mocks.count.mockImplementation(async (args: CountArgs) => {
      const where = args.where as
        | { jobStatus?: { equals?: string } }
        | undefined;
      if (
        args.collection === "orders" &&
        where?.jobStatus?.equals === "on_hold"
      ) {
        throw new Error("count failed");
      }
      if (!base) throw new Error("missing base mock");
      return base(args);
    });

    const data = await loadDashboardData(mocks.payload, req);
    const byKey = Object.fromEntries(
      data.attention.map((entry) => [entry.bucket.key, entry.count])
    );
    expect(byKey.on_hold).toBeNull();
    expect(byKey.unpaid_quotes).toBe(1);
    expect(byKey.failed_payment).toBe(1);
  });
});

describe("loadDashboardData stats and trend", () => {
  it("queries the 30-day Toronto window on createdAt OR paidAt", async () => {
    await loadDashboardData(mocks.payload, req);

    const statsCall = findCalls().find((call) => call.pagination === false);
    const windowStart = "2025-12-17T05:00:00.000Z";
    expect(statsCall).toEqual({
      collection: "orders",
      where: {
        or: [
          { createdAt: { greater_than_equal: windowStart } },
          { paidAt: { greater_than_equal: windowStart } },
        ],
      },
      depth: 0,
      pagination: false,
      select: {
        createdAt: true,
        paidAt: true,
        paymentStatus: true,
        channel: true,
        jobStatus: true,
        invoiceStatus: true,
        totals: true,
      },
      overrideAccess: false,
      req,
    });
  });

  it("computes stats and the 30-day trend from the fetched orders", async () => {
    const data = await loadDashboardData(mocks.payload, req);

    expect(data.stats?.windows.today).toMatchObject({
      newOrders: 1,
      paidRevenue: 150,
      paidOrderCount: 2,
      averageOrderValue: 75,
    });
    expect(data.stats?.channelSplit).toEqual({
      site: 1,
      manual: 1,
      total: 2,
    });

    expect(data.trend).toHaveLength(TREND_DAYS);
    expect(data.trend[TREND_DAYS - 1]).toEqual({
      day: "2026-01-15",
      revenue: 150,
      paidOrderCount: 2,
      isToday: true,
      isPartial: true,
    });
  });

  it("degrades stats/trend to null/[] while other sections still load", async () => {
    const base = mocks.find.getMockImplementation();
    mocks.find.mockImplementation(async (args: FindArgs) => {
      if (args.collection === "orders" && args.pagination === false) {
        throw new Error("stats query failed");
      }
      if (!base) throw new Error("missing base mock");
      return base(args);
    });

    const data = await loadDashboardData(mocks.payload, req);
    expect(data.stats).toBeNull();
    expect(data.trend).toEqual([]);
    expect(data.recentOrders).toHaveLength(2);
    expect(data.ops?.stalePriceRows).toBe(12);
  });
});

describe("loadDashboardData recent orders", () => {
  it("queries the 8 newest orders with a populated client", async () => {
    await loadDashboardData(mocks.payload, req);

    const recentCall = findCalls().find((call) => call.sort === "-createdAt");
    expect(RECENT_ORDERS_LIMIT).toBe(8);
    expect(recentCall).toEqual({
      collection: "orders",
      sort: "-createdAt",
      limit: 8,
      depth: 1,
      select: {
        orderNumber: true,
        client: true,
        channel: true,
        jobStatus: true,
        paymentStatus: true,
        invoiceStatus: true,
        totals: true,
        createdAt: true,
      },
      overrideAccess: false,
      req,
    });
  });

  it("maps recent orders, tolerating a numeric client and missing totals", async () => {
    const data = await loadDashboardData(mocks.payload, req);
    expect(data.recentOrders).toEqual([
      {
        id: 101,
        orderNumber: "GEM-1101",
        clientName: "Acme Print Co",
        channel: "site",
        jobStatus: "in_production",
        paymentStatus: "paid",
        invoiceStatus: "none",
        total: 240.5,
        createdAt: "2026-01-15T14:00:00.000Z",
      },
      {
        id: 102,
        orderNumber: null,
        clientName: null,
        channel: "manual",
        jobStatus: "quote",
        paymentStatus: "unpaid",
        invoiceStatus: "none",
        total: 0,
        createdAt: "2026-01-14T14:00:00.000Z",
      },
    ]);
  });

  it("degrades recent orders to [] when their query fails", async () => {
    const base = mocks.find.getMockImplementation();
    mocks.find.mockImplementation(async (args: FindArgs) => {
      if (args.sort === "-createdAt") throw new Error("recent failed");
      if (!base) throw new Error("missing base mock");
      return base(args);
    });

    const data = await loadDashboardData(mocks.payload, req);
    expect(data.recentOrders).toEqual([]);
    expect(data.stats).not.toBeNull();
  });
});

describe("loadDashboardData ops health", () => {
  it("returns the ops summary values and issues the expected queries", async () => {
    const data = await loadDashboardData(mocks.payload, req);

    expect(data.ops).toEqual({
      priceRefresh: {
        expectedDays: 1,
        lastRefreshAt: "2026-01-15T06:00:00.000Z",
      },
      stalePriceRows: 12,
      pendingUploads: 4,
      activeProducts: 25,
      lastWaveStatusSyncedAt: "2026-01-15T10:00:00.000Z",
      waveSyncAge: "7h ago",
    });

    const counts = countCalls();
    expect(counts.find((call) => call.collection === "product-prices")).toEqual(
      {
        collection: "product-prices",
        where: {
          and: [
            { fetchedAt: { less_than: "2026-01-14T17:00:00.000Z" } },
            { priceOverride: { exists: false } },
          ],
        },
        overrideAccess: false,
        req,
      }
    );
    expect(
      counts.find((call) => call.collection === "pending-uploads")
    ).toEqual({
      collection: "pending-uploads",
      where: {
        status: { equals: "pending" },
        expiresAt: { greater_than: "2026-01-15T17:00:00.000Z" },
      },
      overrideAccess: false,
      req,
    });
    expect(counts.find((call) => call.collection === "products")).toEqual({
      collection: "products",
      where: { active: { equals: true } },
      overrideAccess: false,
      req,
    });

    const waveCall = findCalls().find(
      (call) => call.sort === "-waveStatusSyncedAt"
    );
    expect(waveCall).toEqual({
      collection: "orders",
      where: { waveStatusSyncedAt: { exists: true } },
      sort: "-waveStatusSyncedAt",
      limit: 1,
      depth: 0,
      select: { waveStatusSyncedAt: true },
      overrideAccess: false,
      req,
    });
  });

  it("ignores a leftover price refresh cursor from the retired refresh", async () => {
    mocks.findGlobal.mockResolvedValue({
      priceRefreshDays: "1",
      lastPriceRefreshAt: "2026-01-15T06:00:00.000Z",
      priceRefreshCursor: "4821",
    });

    const data = await loadDashboardData(mocks.payload, req);
    expect(data.ops).not.toHaveProperty("priceRefreshCursorActive");
    expect(data.ops?.priceRefresh).not.toBeNull();
  });

  it("keeps the other ops values when the pricing read fails", async () => {
    mocks.findGlobal.mockRejectedValue(new Error("pricing failed"));

    const data = await loadDashboardData(mocks.payload, req);
    expect(data.ops).not.toBeNull();
    expect(data.ops?.priceRefresh).toBeNull();
    expect(data.ops?.stalePriceRows).toBe(12);
    expect(data.ops?.pendingUploads).toBe(4);
    expect(data.ops?.activeProducts).toBe(25);
    expect(data.ops?.lastWaveStatusSyncedAt).toBe("2026-01-15T10:00:00.000Z");
  });

  it("returns ops: null when every ops query fails, keeping other sections", async () => {
    mocks.findGlobal.mockRejectedValue(new Error("pricing failed"));
    const baseCount = mocks.count.getMockImplementation();
    mocks.count.mockImplementation(async (args: CountArgs) => {
      if (args.collection !== "orders") throw new Error("ops count failed");
      if (!baseCount) throw new Error("missing base mock");
      return baseCount(args);
    });
    const baseFind = mocks.find.getMockImplementation();
    mocks.find.mockImplementation(async (args: FindArgs) => {
      if (args.sort === "-waveStatusSyncedAt") {
        throw new Error("wave sync query failed");
      }
      if (!baseFind) throw new Error("missing base mock");
      return baseFind(args);
    });

    const data = await loadDashboardData(mocks.payload, req);
    expect(data.ops).toBeNull();
    expect(data.stats).not.toBeNull();
    expect(data.recentOrders).toHaveLength(2);
    const byKey = Object.fromEntries(
      data.attention.map((entry) => [entry.bucket.key, entry.count])
    );
    expect(byKey.on_hold).toBe(3);
    expect(byKey.unpaid_quotes).toBe(1);
  });
});

describe("loadDashboardData total failure", () => {
  it("never throws: every section degrades to null/empty", async () => {
    mocks.count.mockRejectedValue(new Error("db down"));
    mocks.find.mockRejectedValue(new Error("db down"));
    mocks.findGlobal.mockRejectedValue(new Error("db down"));

    const data = await loadDashboardData(mocks.payload, req);
    expect(data.attention).toHaveLength(ATTENTION_BUCKETS.length);
    expect(data.attention.every((entry) => entry.count === null)).toBe(true);
    expect(data.stats).toBeNull();
    expect(data.trend).toEqual([]);
    expect(data.recentOrders).toEqual([]);
    expect(data.ops).toBeNull();
    expect(data.generatedAt).toBe(NOW.toISOString());
  });
});
