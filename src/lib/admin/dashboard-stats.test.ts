import {
  JOB_STATUS_VALUES,
  type JobStatus,
} from "@/payload/order-status-transition";
// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  ATTENTION_BUCKETS,
  DAY_MS,
  ORDERS_ADMIN_PATH,
  type OrderLite,
  STATS_WINDOWS,
  barHeights,
  buildOpsHealth,
  computeDailyTrend,
  computeStats,
  dayKey,
  endOfTorontoDay,
  formatElapsedAge,
  lastDayKeys,
  normalizePriceRefreshDays,
  ordersListHref,
  priceRefreshHealth,
  serializeWhere,
  stalePriceCutoff,
  startOfTorontoDay,
  windowBounds,
} from "./dashboard-stats";

const NOW = new Date("2026-01-15T17:00:00.000Z"); // Toronto: 2026-01-15 12:00 EST

describe("Toronto day keys", () => {
  it("uses Toronto local time, not UTC, to decide the calendar day", () => {
    // 2026-01-15 04:30 UTC is still 2026-01-14 23:30 in Toronto (EST, UTC-5).
    expect(dayKey("2026-01-15T04:30:00.000Z")).toBe("2026-01-14");
    expect(dayKey("2026-01-15T05:00:00.000Z")).toBe("2026-01-15");
    // Summer (EDT, UTC-4): the boundary moves to 04:00 UTC.
    expect(dayKey("2026-07-15T03:59:59.000Z")).toBe("2026-07-14");
    expect(dayKey("2026-07-15T04:00:00.000Z")).toBe("2026-07-15");
  });

  it("computes Toronto day boundaries in winter and summer", () => {
    expect(startOfTorontoDay("2026-01-15T17:00:00.000Z").toISOString()).toBe(
      "2026-01-15T05:00:00.000Z"
    );
    expect(endOfTorontoDay("2026-01-15T17:00:00.000Z").toISOString()).toBe(
      "2026-01-16T05:00:00.000Z"
    );
    expect(startOfTorontoDay("2026-07-15T17:00:00.000Z").toISOString()).toBe(
      "2026-07-15T04:00:00.000Z"
    );
    expect(endOfTorontoDay("2026-07-15T17:00:00.000Z").toISOString()).toBe(
      "2026-07-16T04:00:00.000Z"
    );
  });

  it("handles DST transition days (23h and 25h local days)", () => {
    // Spring forward: 2026-03-08 is 23 hours long in Toronto.
    expect(startOfTorontoDay("2026-03-08T17:00:00.000Z").toISOString()).toBe(
      "2026-03-08T05:00:00.000Z"
    );
    expect(endOfTorontoDay("2026-03-08T17:00:00.000Z").toISOString()).toBe(
      "2026-03-09T04:00:00.000Z"
    );
    // Fall back: 2026-11-01 is 25 hours long in Toronto.
    expect(startOfTorontoDay("2026-11-01T17:00:00.000Z").toISOString()).toBe(
      "2026-11-01T04:00:00.000Z"
    );
    expect(endOfTorontoDay("2026-11-01T17:00:00.000Z").toISOString()).toBe(
      "2026-11-02T05:00:00.000Z"
    );
  });

  it("builds the last N day keys inclusive of today, oldest first", () => {
    expect(lastDayKeys(NOW, 3)).toEqual([
      "2026-01-13",
      "2026-01-14",
      "2026-01-15",
    ]);
    expect(lastDayKeys(NOW, 1)).toEqual(["2026-01-15"]);
    expect(lastDayKeys(NOW, 0)).toEqual([]);
    // Crossing a year boundary.
    expect(lastDayKeys("2026-01-01T15:00:00.000Z", 3)).toEqual([
      "2025-12-30",
      "2025-12-31",
      "2026-01-01",
    ]);
    expect(lastDayKeys(NOW, 30)).toHaveLength(30);
    expect(lastDayKeys(NOW, 30)[0]).toBe("2025-12-17");
  });

  it("builds Toronto-aligned window bounds", () => {
    const today = windowBounds(NOW, 1);
    expect(today.start.toISOString()).toBe("2026-01-15T05:00:00.000Z");
    expect(today.end.toISOString()).toBe("2026-01-16T05:00:00.000Z");

    const week = windowBounds(NOW, 7);
    expect(week.start.toISOString()).toBe("2026-01-09T05:00:00.000Z");
    expect(week.end.toISOString()).toBe("2026-01-16T05:00:00.000Z");

    const month = windowBounds(NOW, 30);
    expect(month.start.toISOString()).toBe("2025-12-17T05:00:00.000Z");
    expect(month.end.toISOString()).toBe("2026-01-16T05:00:00.000Z");
  });
});

describe("computeStats", () => {
  const orders: OrderLite[] = [
    {
      // Paid today, created today (site).
      createdAt: "2026-01-15T14:00:00.000Z",
      paidAt: "2026-01-15T14:05:00.000Z",
      paymentStatus: "paid",
      jobStatus: "in_production",
      channel: "site",
      totals: { total: 100 },
    },
    {
      // Created yesterday, paid today (manual).
      createdAt: "2026-01-14T20:00:00.000Z",
      paidAt: "2026-01-15T13:00:00.000Z",
      paymentStatus: "paid",
      jobStatus: "paid",
      channel: "manual",
      totals: { total: 50 },
    },
    {
      // Created 20 days ago, paid today -> revenue today, not a new order today.
      createdAt: "2025-12-26T15:00:00.000Z",
      paidAt: "2026-01-15T12:00:00.000Z",
      paymentStatus: "paid",
      jobStatus: "paid",
      channel: "site",
      totals: { total: 25 },
    },
    {
      // Unpaid quote created today (manual).
      createdAt: "2026-01-15T15:00:00.000Z",
      paidAt: null,
      paymentStatus: "unpaid",
      jobStatus: "quote",
      channel: "manual",
      totals: { total: 80 },
    },
    {
      // Cancelled orders are excluded from newOrders and channel split.
      createdAt: "2026-01-15T16:00:00.000Z",
      paidAt: null,
      paymentStatus: "unpaid",
      jobStatus: "cancelled",
      channel: "site",
      totals: { total: 60 },
    },
    {
      // Paid with no paidAt: counts as a new order but contributes no revenue.
      createdAt: "2026-01-15T16:30:00.000Z",
      paidAt: null,
      paymentStatus: "paid",
      jobStatus: "paid",
      channel: "site",
      totals: { total: 45 },
    },
    {
      // Paid 8 days ago: in 30d but outside 7d.
      createdAt: "2026-01-06T15:00:00.000Z",
      paidAt: "2026-01-07T15:00:00.000Z",
      paymentStatus: "paid",
      jobStatus: "delivered",
      channel: "site",
      totals: { total: 300 },
    },
    {
      // Paid 41 days ago: outside every window.
      createdAt: "2025-12-01T15:00:00.000Z",
      paidAt: "2025-12-05T15:00:00.000Z",
      paymentStatus: "paid",
      jobStatus: "delivered",
      channel: "manual",
      totals: { total: 500 },
    },
  ];

  it("exposes the three stat windows in display order", () => {
    expect(STATS_WINDOWS.map((w) => w.key)).toEqual([
      "today",
      "last7Days",
      "last30Days",
    ]);
  });

  it("computes today's new orders and revenue by paidAt (not createdAt)", () => {
    const { windows } = computeStats(orders, NOW);
    expect(windows.today).toEqual({
      key: "today",
      label: "Today",
      days: 1,
      newOrders: 3,
      paidRevenue: 175,
      paidOrderCount: 3,
      averageOrderValue: 58.33,
    });
  });

  it("computes the 7-day window", () => {
    const { windows } = computeStats(orders, NOW);
    expect(windows.last7Days.newOrders).toBe(4);
    expect(windows.last7Days.paidRevenue).toBe(175);
    expect(windows.last7Days.paidOrderCount).toBe(3);
    expect(windows.last7Days.averageOrderValue).toBe(58.33);
  });

  it("computes the 30-day window", () => {
    const { windows } = computeStats(orders, NOW);
    expect(windows.last30Days.newOrders).toBe(6);
    expect(windows.last30Days.paidRevenue).toBe(475);
    expect(windows.last30Days.paidOrderCount).toBe(4);
    expect(windows.last30Days.averageOrderValue).toBe(118.75);
  });

  it("splits the 30-day channel counts for site vs manual", () => {
    const { channelSplit } = computeStats(orders, NOW);
    expect(channelSplit).toEqual({ site: 4, manual: 2, total: 6 });
  });

  it("is null-safe for AOV and empty inputs", () => {
    const empty = computeStats([], NOW);
    expect(empty.windows.today).toMatchObject({
      newOrders: 0,
      paidRevenue: 0,
      paidOrderCount: 0,
      averageOrderValue: null,
    });
    expect(empty.windows.last7Days.averageOrderValue).toBeNull();
    expect(empty.windows.last30Days.averageOrderValue).toBeNull();
    expect(empty.channelSplit).toEqual({ site: 0, manual: 0, total: 0 });
  });

  it("rounds money to cents without float drift", () => {
    const { windows } = computeStats(
      [
        {
          createdAt: "2026-01-15T14:00:00.000Z",
          paidAt: "2026-01-15T14:00:00.000Z",
          paymentStatus: "paid",
          jobStatus: "paid",
          totals: { total: 0.1 },
        },
        {
          createdAt: "2026-01-15T14:10:00.000Z",
          paidAt: "2026-01-15T14:10:00.000Z",
          paymentStatus: "paid",
          jobStatus: "paid",
          totals: { total: 0.2 },
        },
      ],
      NOW
    );
    expect(windows.today.paidRevenue).toBe(0.3);
    expect(windows.today.averageOrderValue).toBe(0.15);
  });

  it("treats a missing totals.total as zero revenue", () => {
    const { windows } = computeStats(
      [
        {
          createdAt: "2026-01-15T14:00:00.000Z",
          paidAt: "2026-01-15T14:00:00.000Z",
          paymentStatus: "paid",
          jobStatus: "paid",
          totals: null,
        },
      ],
      NOW
    );
    expect(windows.today.paidRevenue).toBe(0);
    expect(windows.today.paidOrderCount).toBe(1);
    expect(windows.today.averageOrderValue).toBe(0);
  });
});

describe("computeDailyTrend", () => {
  const orders: OrderLite[] = [
    {
      // 2026-01-15 04:30 UTC = 2026-01-14 23:30 Toronto -> Jan 14 bucket.
      paidAt: "2026-01-15T04:30:00.000Z",
      paymentStatus: "paid",
      totals: { total: 40 },
    },
    {
      // 2026-01-15 05:30 UTC = 2026-01-15 00:30 Toronto -> today bucket.
      paidAt: "2026-01-15T05:30:00.000Z",
      paymentStatus: "paid",
      totals: { total: 60 },
    },
    {
      paidAt: "2026-01-15T14:00:00.000Z",
      paymentStatus: "paid",
      totals: { total: 25 },
    },
    {
      // Unpaid: ignored even with a paidAt.
      paidAt: "2026-01-15T14:00:00.000Z",
      paymentStatus: "unpaid",
      totals: { total: 999 },
    },
    {
      // Paid before the 30-day window.
      paidAt: "2025-12-16T15:00:00.000Z",
      paymentStatus: "paid",
      totals: { total: 500 },
    },
    {
      // Paid with no paidAt: ignored.
      paidAt: null,
      paymentStatus: "paid",
      totals: { total: 75 },
    },
  ];

  it("buckets paid revenue into 30 Toronto days by paidAt", () => {
    const trend = computeDailyTrend(orders, NOW, 30);
    expect(trend).toHaveLength(30);
    expect(trend[0].day).toBe("2025-12-17");
    expect(trend[28]).toEqual({
      day: "2026-01-14",
      revenue: 40,
      paidOrderCount: 1,
      isToday: false,
      isPartial: false,
    });
    expect(trend[29]).toEqual({
      day: "2026-01-15",
      revenue: 85,
      paidOrderCount: 2,
      isToday: true,
      isPartial: true,
    });
    const total = trend.reduce((sum, point) => sum + point.revenue, 0);
    expect(total).toBe(125);
  });

  it("flags only today as partial", () => {
    const trend = computeDailyTrend(orders, NOW, 30);
    expect(trend.filter((p) => p.isToday).map((p) => p.day)).toEqual([
      "2026-01-15",
    ]);
    expect(trend.filter((p) => p.isPartial).map((p) => p.day)).toEqual([
      "2026-01-15",
    ]);
  });

  it("is all-zero safe for an empty series (no NaN)", () => {
    const trend = computeDailyTrend([], NOW, 30);
    expect(trend).toHaveLength(30);
    expect(trend.every((p) => p.revenue === 0 && p.paidOrderCount === 0)).toBe(
      true
    );
    expect(trend[29].isPartial).toBe(true);
    expect(trend.every((p) => Number.isFinite(p.revenue))).toBe(true);
  });

  it("returns [] when days is zero", () => {
    expect(computeDailyTrend(orders, NOW, 0)).toEqual([]);
  });
});

describe("barHeights", () => {
  it("scales to percentages by default and pixels when given a height", () => {
    expect(barHeights([5, 10, 2.5])).toEqual([50, 100, 25]);
    expect(barHeights([0, 10], 40)).toEqual([0, 40]);
  });

  it("is all-zero safe and floors the scale max at 1", () => {
    expect(barHeights([0, 0, 0])).toEqual([0, 0, 0]);
    expect(barHeights([])).toEqual([]);
    expect(barHeights([0.2, 0.5])).toEqual([20, 50]);
  });

  it("clamps negative and non-finite values to zero", () => {
    expect(barHeights([-5, Number.NaN, 4], 100)).toEqual([0, 0, 100]);
  });
});

describe("attention buckets", () => {
  it("lists the buckets in queue order", () => {
    expect(ATTENTION_BUCKETS.map((bucket) => bucket.key)).toEqual([
      "interac_pending",
      "unpaid_quotes",
      "paid_not_in_production",
      "shipped_awaiting_delivery",
      "paid_no_wave_invoice",
      "wave_mismatch",
      "on_hold",
      "failed_payment",
    ]);
  });

  it("adapts every bucket to the post-#83 lifecycle (no sent_to_sinalite)", () => {
    const serialized = JSON.stringify(ATTENTION_BUCKETS);
    expect(serialized).not.toContain("sent_to_sinalite");
    for (const bucket of ATTENTION_BUCKETS) {
      expect(bucket.label.length).toBeGreaterThan(0);
      expect(bucket.hint.length).toBeGreaterThan(0);
      expect(bucket.tone).toMatch(/^(urgent|warning|info|neutral)$/);
      expect(Object.keys(bucket.where).length).toBeGreaterThan(0);
    }
  });

  it("uses only valid JobStatus values in jobStatus clauses", () => {
    for (const bucket of ATTENTION_BUCKETS) {
      const clause = bucket.where.jobStatus;
      if (!clause || Array.isArray(clause)) continue;
      const value = (clause as { equals?: unknown }).equals;
      if (value === undefined) continue;
      expect(JOB_STATUS_VALUES).toContain(value as JobStatus);
    }
  });

  it("fails compile if sent_to_sinalite is used as a JobStatus", () => {
    // @ts-expect-error "sent_to_sinalite" was removed from the lifecycle
    const invalid: JobStatus = "sent_to_sinalite";
    expect(invalid).toBe("sent_to_sinalite");
  });

  it("generates the href from the same where object as the count query", () => {
    for (const bucket of ATTENTION_BUCKETS) {
      expect(bucket.href).toBe(ordersListHref(bucket.where));
      expect(bucket.href.startsWith(`${ORDERS_ADMIN_PATH}?`)).toBe(true);
    }
    expect(ordersListHref({}, "/admin/collections/orders")).toBe(
      "/admin/collections/orders"
    );
  });

  it("serializes each bucket's where into the expected Payload query string", () => {
    const query = (key: string) =>
      ATTENTION_BUCKETS.find((bucket) => bucket.key === key)?.href;

    expect(query("interac_pending")).toBe(
      `${ORDERS_ADMIN_PATH}?where%5BpaymentStatus%5D%5Bequals%5D=pending&where%5BpaymentProvider%5D%5Bequals%5D=interac`
    );
    expect(query("unpaid_quotes")).toBe(
      `${ORDERS_ADMIN_PATH}?where%5BjobStatus%5D%5Bequals%5D=quote&where%5BpaymentStatus%5D%5Bequals%5D=unpaid`
    );
    expect(query("paid_not_in_production")).toBe(
      `${ORDERS_ADMIN_PATH}?where%5BpaymentStatus%5D%5Bequals%5D=paid&where%5BjobStatus%5D%5Bequals%5D=paid`
    );
    expect(query("shipped_awaiting_delivery")).toBe(
      `${ORDERS_ADMIN_PATH}?where%5BjobStatus%5D%5Bequals%5D=shipped`
    );
    expect(query("paid_no_wave_invoice")).toBe(
      `${ORDERS_ADMIN_PATH}?where%5BpaymentStatus%5D%5Bequals%5D=paid&where%5BinvoiceStatus%5D%5Bequals%5D=none`
    );
    expect(query("wave_mismatch")).toBe(
      `${ORDERS_ADMIN_PATH}?where%5BpaymentStatus%5D%5Bequals%5D=paid&where%5BinvoiceStatus%5D%5Bin%5D%5B0%5D=DRAFT&where%5BinvoiceStatus%5D%5Bin%5D%5B1%5D=SAVED&where%5BinvoiceStatus%5D%5Bin%5D%5B2%5D=UNSENT&where%5BinvoiceStatus%5D%5Bin%5D%5B3%5D=SENT&where%5BinvoiceStatus%5D%5Bin%5D%5B4%5D=VIEWED&where%5BinvoiceStatus%5D%5Bin%5D%5B5%5D=PARTIAL&where%5BinvoiceStatus%5D%5Bin%5D%5B6%5D=UNPAID&where%5BinvoiceStatus%5D%5Bin%5D%5B7%5D=OVERDUE`
    );
    expect(query("on_hold")).toBe(
      `${ORDERS_ADMIN_PATH}?where%5BjobStatus%5D%5Bequals%5D=on_hold`
    );
    expect(query("failed_payment")).toBe(
      `${ORDERS_ADMIN_PATH}?where%5BpaymentStatus%5D%5Bequals%5D=failed`
    );
  });

  it("serializes nested and/or clauses", () => {
    expect(
      serializeWhere({
        and: [
          { jobStatus: { equals: "shipped" } },
          { paymentStatus: { equals: "paid" } },
        ],
      })
    ).toBe(
      "where%5Band%5D%5B0%5D%5BjobStatus%5D%5Bequals%5D=shipped&where%5Band%5D%5B1%5D%5BpaymentStatus%5D%5Bequals%5D=paid"
    );
    expect(
      serializeWhere({
        or: [
          { jobStatus: { equals: "quote" } },
          { jobStatus: { equals: "on_hold" } },
        ],
      })
    ).toBe(
      "where%5Bor%5D%5B0%5D%5BjobStatus%5D%5Bequals%5D=quote&where%5Bor%5D%5B1%5D%5BjobStatus%5D%5Bequals%5D=on_hold"
    );
  });

  it("round-trips every bucket href through a qs-style bracket parser", () => {
    for (const bucket of ATTENTION_BUCKETS) {
      const queryString = bucket.href.slice(bucket.href.indexOf("?") + 1);
      expect(parseQueryString(queryString)).toEqual({ where: bucket.where });
    }
  });
});

describe("ops health helpers", () => {
  it("normalizes priceRefreshDays with a 1-day default", () => {
    expect(normalizePriceRefreshDays("3")).toBe(3);
    expect(normalizePriceRefreshDays(7)).toBe(7);
    expect(normalizePriceRefreshDays(null)).toBe(1);
    expect(normalizePriceRefreshDays(undefined)).toBe(1);
    expect(normalizePriceRefreshDays("")).toBe(1);
    expect(normalizePriceRefreshDays("0")).toBe(1);
    expect(normalizePriceRefreshDays(-2)).toBe(1);
  });

  it("flags a price refresh stale after cadence x 1.5", () => {
    const fresh = priceRefreshHealth({
      lastPriceRefreshAt: "2026-01-14T12:00:00.000Z",
      priceRefreshDays: "1",
      now: "2026-01-15T12:00:00.000Z",
    });
    expect(fresh).toEqual({
      stale: false,
      ageHours: 24,
      expectedDays: 1,
      thresholdDays: 1.5,
      lastRefreshAt: "2026-01-14T12:00:00.000Z",
    });

    // Exactly at the 36h threshold is not stale; one hour past it is.
    expect(
      priceRefreshHealth({
        lastPriceRefreshAt: "2026-01-14T00:00:00.000Z",
        priceRefreshDays: 1,
        now: "2026-01-15T12:00:00.000Z",
      }).stale
    ).toBe(false);
    expect(
      priceRefreshHealth({
        lastPriceRefreshAt: "2026-01-13T23:00:00.000Z",
        priceRefreshDays: 1,
        now: "2026-01-15T12:00:00.000Z",
      }).stale
    ).toBe(true);
  });

  it("scales the threshold with the 3- and 7-day cadences", () => {
    const threeDays = priceRefreshHealth({
      lastPriceRefreshAt: "2026-01-11T12:00:00.000Z", // 96h old
      priceRefreshDays: "3",
      now: "2026-01-15T12:00:00.000Z",
    });
    expect(threeDays.thresholdDays).toBe(4.5);
    expect(threeDays.stale).toBe(false);

    const threeDaysStale = priceRefreshHealth({
      lastPriceRefreshAt: "2026-01-10T12:00:00.000Z", // 120h old
      priceRefreshDays: "3",
      now: "2026-01-15T12:00:00.000Z",
    });
    expect(threeDaysStale.stale).toBe(true);

    const sevenDays = priceRefreshHealth({
      lastPriceRefreshAt: "2026-01-05T12:00:00.000Z", // 10 days old
      priceRefreshDays: "7",
      now: "2026-01-15T12:00:00.000Z",
    });
    expect(sevenDays.thresholdDays).toBe(10.5);
    expect(sevenDays.stale).toBe(false);
  });

  it("treats a never-refreshed price cache as stale", () => {
    expect(
      priceRefreshHealth({
        lastPriceRefreshAt: null,
        priceRefreshDays: "1",
        now: NOW,
      })
    ).toEqual({
      stale: true,
      ageHours: null,
      expectedDays: 1,
      thresholdDays: 1.5,
      lastRefreshAt: null,
    });
  });

  it("computes the stale product-price cutoff from the cadence", () => {
    expect(
      stalePriceCutoff({ priceRefreshDays: "7", now: NOW }).toISOString()
    ).toBe(new Date(NOW.getTime() - 7 * DAY_MS).toISOString());
    expect(
      stalePriceCutoff({ priceRefreshDays: null, now: NOW }).toISOString()
    ).toBe(new Date(NOW.getTime() - DAY_MS).toISOString());
  });

  it("formats elapsed freshness ages", () => {
    const from = "2026-01-15T12:00:00.000Z";
    expect(formatElapsedAge(null, NOW)).toBe("never");
    expect(formatElapsedAge(from, new Date("2026-01-15T12:00:30.000Z"))).toBe(
      "just now"
    );
    expect(formatElapsedAge(from, new Date("2026-01-15T12:05:00.000Z"))).toBe(
      "5m ago"
    );
    expect(formatElapsedAge(from, new Date("2026-01-15T15:00:00.000Z"))).toBe(
      "3h ago"
    );
    expect(formatElapsedAge(from, new Date("2026-01-17T13:00:00.000Z"))).toBe(
      "2d ago"
    );
  });

  it("builds the ops summary from loaded inputs", () => {
    const ops = buildOpsHealth({
      pricing: {
        lastPriceRefreshAt: "2026-01-15T06:00:00.000Z",
        priceRefreshDays: "1",
      },
      stalePriceRows: 12,
      pendingUploads: 4,
      activeProducts: 25,
      lastWaveStatusSyncedAt: "2026-01-15T10:00:00.000Z",
      now: NOW,
    });
    expect(ops).toEqual({
      priceRefresh: {
        stale: false,
        ageHours: 11,
        expectedDays: 1,
        thresholdDays: 1.5,
        lastRefreshAt: "2026-01-15T06:00:00.000Z",
      },
      priceRefreshCursorActive: false,
      stalePriceRows: 12,
      pendingUploads: 4,
      activeProducts: 25,
      lastWaveStatusSyncedAt: "2026-01-15T10:00:00.000Z",
      waveSyncAge: "7h ago",
    });
  });

  it("handles a failed pricing read and missing Wave sync", () => {
    const ops = buildOpsHealth({
      pricing: null,
      stalePriceRows: null,
      pendingUploads: null,
      activeProducts: 25,
      lastWaveStatusSyncedAt: null,
      now: NOW,
    });
    expect(ops.priceRefresh).toBeNull();
    expect(ops.priceRefreshCursorActive).toBe(false);
    expect(ops.lastWaveStatusSyncedAt).toBeNull();
    expect(ops.waveSyncAge).toBe("never");
    expect(ops.activeProducts).toBe(25);
  });

  it("flags a non-empty price refresh cursor as an unfinished run", () => {
    const ops = buildOpsHealth({
      pricing: {
        lastPriceRefreshAt: "2026-01-15T06:00:00.000Z",
        priceRefreshDays: "1",
        priceRefreshCursor: " 4821 ",
      },
      stalePriceRows: 0,
      pendingUploads: 0,
      activeProducts: 25,
      lastWaveStatusSyncedAt: null,
      now: NOW,
    });
    expect(ops.priceRefreshCursorActive).toBe(true);
  });
});

// --- test helpers ----------------------------------------------------------

type ParsedNode = Record<string, unknown> | unknown[];

function assignSegments(
  root: Record<string, unknown>,
  segments: string[],
  value: string
): void {
  let node: ParsedNode = root;
  for (let i = 0; i < segments.length; i += 1) {
    const segment = segments[i];
    const isLast = i === segments.length - 1;
    if (isLast) {
      if (Array.isArray(node)) node[Number(segment)] = value;
      else node[segment] = value;
      return;
    }
    const nextIsIndex = /^\d+$/.test(segments[i + 1]);
    const existing = Array.isArray(node)
      ? node[Number(segment)]
      : node[segment];
    if (existing === undefined) {
      const created: ParsedNode = nextIsIndex ? [] : {};
      if (Array.isArray(node)) node[Number(segment)] = created;
      else node[segment] = created;
      node = created;
    } else {
      node = existing as ParsedNode;
    }
  }
}

/** Minimal `qs.parse`-style bracket expander for round-trip assertions. */
function parseQueryString(query: string): Record<string, unknown> {
  const root: Record<string, unknown> = {};
  for (const part of query.split("&")) {
    if (!part) continue;
    const eq = part.indexOf("=");
    const rawKey = eq === -1 ? part : part.slice(0, eq);
    const rawValue = eq === -1 ? "" : part.slice(eq + 1);
    const key = decodeURIComponent(rawKey);
    const segments = key.replace(/\]/g, "").split("[");
    assignSegments(root, segments, decodeURIComponent(rawValue));
  }
  return root;
}
