import type { Order, Pricing } from "@/payload-types";
import type { Payload, PayloadRequest, Where } from "payload";
import { cache } from "react";
import {
  ATTENTION_BUCKETS,
  type AttentionBucket,
  buildOpsHealth,
  computeDailyTrend,
  computeStats,
  type DashboardStats,
  type OpsHealth,
  type OrderLite,
  type RecentOrderRow,
  stalePriceCutoff,
  type TrendPoint,
  windowBounds,
} from "./dashboard-stats";

/**
 * Server-side data loader for the operator dashboard.
 *
 * Every read goes through the local API with `overrideAccess: false` and the
 * admin request (`req`), so the Orders/Products/Pricing collection access
 * rules stay the single security boundary — a customer request can never read
 * another client's orders through this loader. Each section is wrapped in its
 * own try/catch: a failing query degrades to null/empty for that section rather
 * than crashing the whole dashboard.
 */

export const TREND_DAYS = 30;
export const RECENT_ORDERS_LIMIT = 8;

export type AttentionCount = {
  bucket: AttentionBucket;
  count: number | null;
};

export type DashboardData = {
  attention: AttentionCount[];
  stats: DashboardStats | null;
  trend: TrendPoint[];
  recentOrders: RecentOrderRow[];
  ops: OpsHealth | null;
  generatedAt: string;
};

async function attempt<T>(run: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await run();
  } catch {
    return fallback;
  }
}

async function loadAttention(
  payload: Payload,
  req: PayloadRequest
): Promise<AttentionCount[]> {
  return Promise.all(
    ATTENTION_BUCKETS.map(async (bucket) => {
      const count = await attempt(async () => {
        const result = await payload.count({
          collection: "orders",
          where: bucket.where as Where,
          overrideAccess: false,
          req,
        });
        return result.totalDocs;
      }, null);
      return { bucket, count };
    })
  );
}

async function loadStatsAndTrend(
  payload: Payload,
  req: PayloadRequest,
  now: Date
): Promise<{ stats: DashboardStats | null; trend: TrendPoint[] }> {
  // Revenue is bucketed by `paidAt`, so include orders created before the
  // window whose payment landed inside it (`OR paidAt >= start`) rather than
  // filtering on `createdAt` alone.
  const startIso = windowBounds(now, TREND_DAYS).start.toISOString();
  try {
    const result = await payload.find({
      collection: "orders",
      where: {
        or: [
          { createdAt: { greater_than_equal: startIso } },
          { paidAt: { greater_than_equal: startIso } },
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
    const orders = result.docs as OrderLite[];
    return {
      stats: computeStats(orders, now),
      trend: computeDailyTrend(orders, now, TREND_DAYS),
    };
  } catch {
    return { stats: null, trend: [] };
  }
}

type RecentOrderDoc = {
  id: number;
  orderNumber?: string | null;
  client?: Order["client"];
  channel: Order["channel"];
  jobStatus: Order["jobStatus"];
  paymentStatus: Order["paymentStatus"];
  invoiceStatus: Order["invoiceStatus"];
  totals?: Order["totals"];
  createdAt: string;
};

function clientNameOf(client: RecentOrderDoc["client"]): string | null {
  if (!client || typeof client !== "object") return null;
  const name = (client as { name?: unknown }).name;
  return typeof name === "string" && name.trim() !== "" ? name : null;
}

function toRecentOrderRow(doc: RecentOrderDoc): RecentOrderRow {
  const total = doc.totals?.total;
  return {
    id: doc.id,
    orderNumber: doc.orderNumber ?? null,
    clientName: clientNameOf(doc.client),
    channel: doc.channel,
    jobStatus: doc.jobStatus,
    paymentStatus: doc.paymentStatus,
    invoiceStatus: doc.invoiceStatus,
    total: typeof total === "number" && Number.isFinite(total) ? total : 0,
    createdAt: doc.createdAt,
  };
}

async function loadRecentOrders(
  payload: Payload,
  req: PayloadRequest
): Promise<RecentOrderRow[]> {
  try {
    const result = await payload.find({
      collection: "orders",
      sort: "-createdAt",
      limit: RECENT_ORDERS_LIMIT,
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
    return result.docs.map((doc) => toRecentOrderRow(doc));
  } catch {
    return [];
  }
}

async function loadOpsHealth(
  payload: Payload,
  req: PayloadRequest,
  now: Date
): Promise<OpsHealth | null> {
  const pricing = await attempt<Pick<
    Pricing,
    "lastPriceRefreshAt" | "priceRefreshDays" | "priceRefreshCursor"
  > | null>(
    () =>
      payload.findGlobal({
        slug: "pricing",
        depth: 0,
        overrideAccess: false,
        req,
      }),
    null
  );

  const cutoffIso = stalePriceCutoff({
    priceRefreshDays: pricing?.priceRefreshDays ?? null,
    now,
  }).toISOString();
  const nowIso = now.toISOString();

  const [stalePriceRows, pendingUploads, activeProducts, lastWaveSync] =
    await Promise.all([
      attempt(async () => {
        const result = await payload.count({
          collection: "product-prices",
          where: { fetchedAt: { less_than: cutoffIso } },
          overrideAccess: false,
          req,
        });
        return result.totalDocs;
      }, null),
      attempt(async () => {
        // NOTE: the `pending-uploads` collection currently denies all reads
        // (`read: () => false`), so with `overrideAccess: false` this count
        // yields null (attempt catches the Forbidden error) until slice 2
        // relaxes operator access for this aggregate.
        const result = await payload.count({
          collection: "pending-uploads",
          where: {
            status: { equals: "pending" },
            expiresAt: { greater_than: nowIso },
          },
          overrideAccess: false,
          req,
        });
        return result.totalDocs;
      }, null),
      attempt(async () => {
        const result = await payload.count({
          collection: "products",
          where: { active: { equals: true } },
          overrideAccess: false,
          req,
        });
        return result.totalDocs;
      }, null),
      attempt(async () => {
        const result = await payload.find({
          collection: "orders",
          // Filter out never-synced orders explicitly: Postgres sorts NULLs
          // first on DESC, so an unfiltered `-waveStatusSyncedAt` sort could
          // return a null row instead of the newest synced timestamp.
          where: { waveStatusSyncedAt: { exists: true } },
          sort: "-waveStatusSyncedAt",
          limit: 1,
          depth: 0,
          select: { waveStatusSyncedAt: true },
          overrideAccess: false,
          req,
        });
        return result.docs[0]?.waveStatusSyncedAt ?? null;
      }, null),
    ]);

  const allFailed =
    pricing === null &&
    stalePriceRows === null &&
    pendingUploads === null &&
    activeProducts === null &&
    lastWaveSync === null;
  if (allFailed) return null;

  return buildOpsHealth({
    pricing,
    stalePriceRows,
    pendingUploads,
    activeProducts,
    lastWaveStatusSyncedAt: lastWaveSync,
    now,
  });
}

/**
 * Load every dashboard section in parallel. Memoized with React `cache` so the
 * dashboard view and any nested server components share one set of queries per
 * request. Pass the admin request's Payload instance and `req`
 * (`req.payload` from the dashboard RSC props).
 */
export const loadDashboardData = cache(
  async (payload: Payload, req: PayloadRequest): Promise<DashboardData> => {
    const now = new Date();
    const [attention, statsAndTrend, recentOrders, ops] = await Promise.all([
      loadAttention(payload, req),
      loadStatsAndTrend(payload, req, now),
      loadRecentOrders(payload, req),
      loadOpsHealth(payload, req, now),
    ]);
    return {
      attention,
      stats: statsAndTrend.stats,
      trend: statsAndTrend.trend,
      recentOrders,
      ops,
      generatedAt: now.toISOString(),
    };
  }
);
