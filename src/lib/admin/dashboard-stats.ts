/**
 * Pure operator-dashboard helpers: Toronto day keys and boundaries, stat
 * windows, the 30-day revenue trend, chart bar scaling, attention-queue
 * buckets and ops-health math.
 *
 * This module deliberately has NO Payload or React imports so it can be
 * imported by the server loader (`dashboard-data.ts`), unit tests, and the
 * dashboard's client components without dragging server-only code into the
 * browser bundle.
 *
 * The attention buckets are defined ONCE: each bucket's `where` drives both the
 * `payload.count` query (see `dashboard-data.ts`) and its Orders-list `href`,
 * serialized from that same object by `serializeWhere`. That keeps the count
 * badge and the filtered list behind it from ever drifting apart.
 */

import { roundMoney } from "@/lib/checkout";
import type { Order } from "@/payload-types";
import type { JobStatus } from "@/payload/order-status-transition";

export type { JobStatus };

/** Literal unions mirrored from the generated Order type. */
export type PaymentStatus = Order["paymentStatus"];
export type InvoiceStatus = Order["invoiceStatus"];
export type OrderChannel = Order["channel"];

type MutuallyAssignable<A, B> = [A] extends [B]
  ? [B] extends [A]
    ? true
    : false
  : false;
type Assert<T extends true> = T;

/**
 * Compile-time guard: the pure lifecycle union (`JobStatus`) and the generated
 * `Order["jobStatus"]` must stay identical. A status added or renamed on one
 * side without the other fails `tsc` here.
 */
export type JobStatusMatchesOrder = Assert<
  MutuallyAssignable<JobStatus, Order["jobStatus"]>
>;

// ---------------------------------------------------------------------------
// Toronto day keys and boundaries
// ---------------------------------------------------------------------------

/** All dashboard day boundaries use the print shop's local time. */
export const DASHBOARD_TIME_ZONE = "America/Toronto";
export const DAY_MS = 86_400_000;
export const HOURS_PER_DAY = 24;

const dayKeyFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: DASHBOARD_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const partsFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: DASHBOARD_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

type DateInput = Date | string | number;

function toDate(value: DateInput | null | undefined): Date | null {
  if (value == null) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

type CalendarParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
};

function partsOf(formatter: Intl.DateTimeFormat, date: Date): CalendarParts {
  const parts: CalendarParts = {
    year: 0,
    month: 0,
    day: 0,
    hour: 0,
    minute: 0,
    second: 0,
  };
  for (const part of formatter.formatToParts(date)) {
    if (
      part.type === "year" ||
      part.type === "month" ||
      part.type === "day" ||
      part.type === "hour" ||
      part.type === "minute" ||
      part.type === "second"
    ) {
      parts[part.type] = Number(part.value);
    }
  }
  return parts;
}

/** Format a `YYYY-MM-DD` Toronto calendar day. */
export function dayKey(value: DateInput): string {
  const date = toDate(value);
  if (!date) throw new RangeError("dayKey requires a valid date");
  const { year, month, day } = partsOf(dayKeyFormatter, date);
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function dayKeyParts(key: string): {
  year: number;
  month: number;
  day: number;
} {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!match) throw new RangeError(`Invalid Toronto day key: ${key}`);
  return {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
  };
}

/** Shift a `YYYY-MM-DD` calendar key by whole days (DST-safe). */
function addDaysToDayKey(key: string, delta: number): string {
  const { year, month, day } = dayKeyParts(key);
  const shifted = new Date(Date.UTC(year, month - 1, day + delta));
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const d = String(shifted.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Offset (ms) of Toronto wall-clock time from UTC at a given instant. */
function torontoOffsetMs(instant: Date): number {
  const { year, month, day, hour, minute, second } = partsOf(
    partsFormatter,
    instant
  );
  const localAsUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  const instantSeconds = Math.floor(instant.getTime() / 1000) * 1000;
  return localAsUtc - instantSeconds;
}

function torontoDayStartFromKey(key: string): Date {
  const { year, month, day } = dayKeyParts(key);
  const utcMidnight = Date.UTC(year, month - 1, day);
  // Start from UTC midnight, shift by the Toronto offset at that guess, then
  // refine once so DST-transition days land on the correct local midnight.
  let startMs = utcMidnight - torontoOffsetMs(new Date(utcMidnight));
  startMs = utcMidnight - torontoOffsetMs(new Date(startMs));
  return new Date(startMs);
}

/** The instant Toronto's calendar day containing `value` begins. */
export function startOfTorontoDay(value: DateInput): Date {
  return torontoDayStartFromKey(dayKey(value));
}

/** The instant the next Toronto calendar day begins (exclusive end of day). */
export function endOfTorontoDay(value: DateInput): Date {
  return torontoDayStartFromKey(addDaysToDayKey(dayKey(value), 1));
}

/**
 * The last `count` Toronto day keys, inclusive of today, oldest first.
 * E.g. `lastDayKeys(now, 3)` -> `[day-2, day-1, today]`.
 */
export function lastDayKeys(now: DateInput, count: number): string[] {
  const span = Math.max(0, Math.floor(count));
  const today = dayKey(now);
  const keys: string[] = [];
  for (let offset = span - 1; offset >= 0; offset -= 1) {
    keys.push(addDaysToDayKey(today, -offset));
  }
  return keys;
}

export type WindowBounds = {
  /** Inclusive start instant. */
  start: Date;
  /** Exclusive end instant (start of tomorrow in Toronto). */
  end: Date;
};

/**
 * Toronto-aligned bounds for the last `days` calendar days, inclusive of today.
 * `days: 1` is today only; `days: 7` starts at midnight six days ago.
 */
export function windowBounds(now: DateInput, days: number): WindowBounds {
  const span = Math.max(1, Math.floor(days));
  const today = dayKey(now);
  const firstKey = addDaysToDayKey(today, -(span - 1));
  const endKey = addDaysToDayKey(today, 1);
  return {
    start: torontoDayStartFromKey(firstKey),
    end: torontoDayStartFromKey(endKey),
  };
}

function withinBounds(date: Date | null, bounds: WindowBounds): boolean {
  if (!date) return false;
  const ms = date.getTime();
  return ms >= bounds.start.getTime() && ms < bounds.end.getTime();
}

// ---------------------------------------------------------------------------
// Stat windows
// ---------------------------------------------------------------------------

export type StatsWindowKey = "today" | "last7Days" | "last30Days";

export type StatsWindowDef = {
  key: StatsWindowKey;
  label: string;
  days: number;
};

/** The three headline windows, in display order. */
export const STATS_WINDOWS: readonly StatsWindowDef[] = [
  { key: "today", label: "Today", days: 1 },
  { key: "last7Days", label: "7 days", days: 7 },
  { key: "last30Days", label: "30 days", days: 30 },
];

export type OrderLite = {
  createdAt?: string | Date | null;
  paidAt?: string | Date | null;
  paymentStatus?: PaymentStatus | null;
  jobStatus?: JobStatus | null;
  invoiceStatus?: InvoiceStatus | null;
  totals?: { total?: number | null } | null;
  channel?: OrderChannel | null;
};

export type WindowStats = {
  key: StatsWindowKey;
  label: string;
  days: number;
  /** Orders created in the window, excluding `cancelled`. */
  newOrders: number;
  /** Sum of `totals.total` for paid orders whose `paidAt` is in the window. */
  paidRevenue: number;
  paidOrderCount: number;
  /** `paidRevenue / paidOrderCount`, or null when no paid orders. */
  averageOrderValue: number | null;
};

export type ChannelSplit = {
  site: number;
  manual: number;
  total: number;
};

export type DashboardStats = {
  windows: Record<StatsWindowKey, WindowStats>;
  /** 30-day channel split (non-cancelled orders created in the window). */
  channelSplit: ChannelSplit;
};

function orderTotal(order: OrderLite): number {
  const total = order.totals?.total;
  return typeof total === "number" && Number.isFinite(total) ? total : 0;
}

function computeWindowStats(
  orders: readonly OrderLite[],
  def: StatsWindowDef,
  bounds: WindowBounds
): WindowStats {
  let newOrders = 0;
  let paidRevenue = 0;
  let paidOrderCount = 0;

  for (const order of orders) {
    if (
      order.jobStatus !== "cancelled" &&
      withinBounds(toDate(order.createdAt), bounds)
    ) {
      newOrders += 1;
    }
    if (order.paymentStatus !== "paid") continue;
    if (!withinBounds(toDate(order.paidAt), bounds)) continue;
    paidRevenue += orderTotal(order);
    paidOrderCount += 1;
  }

  return {
    key: def.key,
    label: def.label,
    days: def.days,
    newOrders,
    paidRevenue: roundMoney(paidRevenue),
    paidOrderCount,
    averageOrderValue:
      paidOrderCount > 0 ? roundMoney(paidRevenue / paidOrderCount) : null,
  };
}

function computeChannelSplit(
  orders: readonly OrderLite[],
  bounds: WindowBounds
): ChannelSplit {
  let site = 0;
  let manual = 0;
  for (const order of orders) {
    if (order.jobStatus === "cancelled") continue;
    if (!withinBounds(toDate(order.createdAt), bounds)) continue;
    if (order.channel === "site") site += 1;
    else if (order.channel === "manual") manual += 1;
  }
  return { site, manual, total: site + manual };
}

/**
 * Today/7d/30d headline stats over a list of order-lite rows.
 * New orders are bucketed by `createdAt`; revenue is bucketed by `paidAt`.
 */
export function computeStats(
  orders: readonly OrderLite[],
  now: DateInput = new Date()
): DashboardStats {
  const windows = {} as Record<StatsWindowKey, WindowStats>;
  for (const def of STATS_WINDOWS) {
    windows[def.key] = computeWindowStats(
      orders,
      def,
      windowBounds(now, def.days)
    );
  }
  const channelSplit = computeChannelSplit(orders, windowBounds(now, 30));
  return { windows, channelSplit };
}

// ---------------------------------------------------------------------------
// 30-day daily trend + chart scaling
// ---------------------------------------------------------------------------

export type TrendPoint = {
  /** Toronto calendar day, `YYYY-MM-DD`. */
  day: string;
  revenue: number;
  paidOrderCount: number;
  isToday: boolean;
  /** True for today's still-in-progress day (same as `isToday`). */
  isPartial: boolean;
};

/** One point per Toronto day (oldest first), paid revenue bucketed by `paidAt`. */
export function computeDailyTrend(
  orders: readonly OrderLite[],
  now: DateInput = new Date(),
  days = 30
): TrendPoint[] {
  const keys = lastDayKeys(now, days);
  if (keys.length === 0) return [];

  const indexByDay = new Map(keys.map((key, index) => [key, index]));
  const revenue = keys.map(() => 0);
  const counts = keys.map(() => 0);

  for (const order of orders) {
    if (order.paymentStatus !== "paid") continue;
    const paid = toDate(order.paidAt);
    if (!paid) continue;
    const index = indexByDay.get(dayKey(paid));
    if (index === undefined) continue;
    revenue[index] += orderTotal(order);
    counts[index] += 1;
  }

  const todayKey = keys[keys.length - 1];
  return keys.map((day, index) => {
    const isToday = day === todayKey;
    return {
      day,
      revenue: roundMoney(revenue[index]),
      paidOrderCount: counts[index],
      isToday,
      isPartial: isToday,
    };
  });
}

/**
 * Scale a series to bar heights (percentage by default, or px when a
 * `maxHeightPx` is passed). The scale denominator has a floor of 1 so tiny
 * values do not blow up, and an all-zero/empty series yields all-zero heights
 * instead of NaN. Negative/non-finite values clamp to 0.
 */
export function barHeights(
  values: readonly number[],
  maxHeightPx = 100
): number[] {
  let max = 1;
  for (const value of values) {
    if (Number.isFinite(value) && value > max) max = value;
  }
  return values.map((value) => {
    const safe = Number.isFinite(value) && value > 0 ? value : 0;
    return Math.round((safe / max) * maxHeightPx * 100) / 100;
  });
}

// ---------------------------------------------------------------------------
// Attention buckets + where-query serializer
// ---------------------------------------------------------------------------

export type WherePrimitive = string | number | boolean;

export type WhereFieldCondition = {
  equals?: WherePrimitive;
  not_equals?: WherePrimitive;
  in?: readonly WherePrimitive[];
  not_in?: readonly WherePrimitive[];
  exists?: boolean;
};

/**
 * The subset of Payload's `Where` shape the dashboard uses: `and`/`or` arrays
 * of nested clauses plus per-field operator objects.
 */
export type OrderWhere = {
  and?: readonly OrderWhere[];
  or?: readonly OrderWhere[];
} & {
  [field: string]: WhereFieldCondition | readonly OrderWhere[] | undefined;
};

export const ORDERS_ADMIN_PATH = "/admin/collections/orders";

function appendConditionPairs(
  condition: WhereFieldCondition,
  path: string,
  pairs: string[]
): void {
  for (const [operator, operand] of Object.entries(condition)) {
    if (operand === undefined || operand === null) continue;
    const opPath = `${path}[${operator}]`;
    if (Array.isArray(operand)) {
      operand.forEach((item, index) => {
        const key = encodeURIComponent(`${opPath}[${index}]`);
        pairs.push(`${key}=${encodeURIComponent(String(item))}`);
      });
      continue;
    }
    pairs.push(
      `${encodeURIComponent(opPath)}=${encodeURIComponent(String(operand))}`
    );
  }
}

function appendWherePairs(
  where: OrderWhere,
  prefix: string,
  pairs: string[]
): void {
  for (const [key, value] of Object.entries(where)) {
    if (value === undefined || value === null) continue;
    const path = `${prefix}[${key}]`;
    if (key === "and" || key === "or") {
      if (!Array.isArray(value)) continue;
      (value as readonly OrderWhere[]).forEach((child, index) => {
        appendWherePairs(child, `${path}[${index}]`, pairs);
      });
      continue;
    }
    if (Array.isArray(value)) continue;
    appendConditionPairs(value as WhereFieldCondition, path, pairs);
  }
}

/**
 * Serialize a `where` object into Payload's nested query-string format
 * (`where%5BjobStatus%5D%5Bequals%5D=quote&...`), matching the `qs.stringify`
 * output Payload's list view parses back with `qs.parse` (depth 10).
 * Boolean/`equals` operators and indexed `in` arrays are supported.
 */
export function serializeWhere(where: OrderWhere): string {
  const pairs: string[] = [];
  appendWherePairs(where, "where", pairs);
  return pairs.join("&");
}

/** Build the admin Orders-list URL filtered by `where`. */
export function ordersListHref(
  where: OrderWhere,
  basePath: string = ORDERS_ADMIN_PATH
): string {
  const query = serializeWhere(where);
  return query ? `${basePath}?${query}` : basePath;
}

export type AttentionTone = "urgent" | "warning" | "info" | "neutral";

export type AttentionBucketKey =
  | "interac_pending"
  | "unpaid_quotes"
  | "paid_not_in_production"
  | "shipped_awaiting_delivery"
  | "paid_no_wave_invoice"
  | "wave_mismatch"
  | "on_hold"
  | "failed_payment";

export type AttentionBucket = {
  key: AttentionBucketKey;
  label: string;
  hint: string;
  where: OrderWhere;
  /** Admin Orders-list link derived from `where` (same object as the count). */
  href: string;
  tone: AttentionTone;
};

type AttentionBucketSpec = Omit<AttentionBucket, "href">;

function jobStatusIs(value: JobStatus): OrderWhere {
  return { jobStatus: { equals: value } };
}

function paymentStatusIs(value: PaymentStatus): OrderWhere {
  return { paymentStatus: { equals: value } };
}

function invoiceStatusIs(value: InvoiceStatus): OrderWhere {
  return { invoiceStatus: { equals: value } };
}

/**
 * Invoice statuses that mean "the order is paid but the Wave invoice is not":
 * every non-terminal, non-none status (only PAID and OVERPAID are terminal).
 */
const WAVE_MISMATCH_INVOICE_STATUSES: readonly InvoiceStatus[] = [
  "DRAFT",
  "SAVED",
  "UNSENT",
  "SENT",
  "VIEWED",
  "PARTIAL",
  "UNPAID",
  "OVERDUE",
];

const ATTENTION_BUCKET_SPECS: readonly AttentionBucketSpec[] = [
  {
    key: "interac_pending",
    label: "Interac pending — confirm payment",
    hint: "Customer sent an Interac e-Transfer; confirm receipt to mark the order paid.",
    tone: "urgent",
    where: {
      ...paymentStatusIs("pending"),
      paymentProvider: { equals: "interac" },
    },
  },
  {
    key: "unpaid_quotes",
    label: "Unpaid quotes awaiting payment",
    hint: "Quotes with no payment recorded yet.",
    tone: "warning",
    where: {
      ...jobStatusIs("quote"),
      ...paymentStatusIs("unpaid"),
    },
  },
  {
    key: "paid_not_in_production",
    label: "Paid — not yet in production",
    hint: "Payment confirmed; the job has not moved to In production.",
    tone: "info",
    where: {
      ...paymentStatusIs("paid"),
      ...jobStatusIs("paid"),
    },
  },
  {
    key: "shipped_awaiting_delivery",
    label: "Shipped — awaiting delivery",
    hint: "Mark delivered once the customer receives the order.",
    tone: "info",
    where: jobStatusIs("shipped"),
  },
  {
    key: "paid_no_wave_invoice",
    label: "Paid, no Wave invoice yet",
    hint: "Payment recorded but no Wave invoice exists on the order.",
    tone: "warning",
    where: {
      ...paymentStatusIs("paid"),
      ...invoiceStatusIs("none"),
    },
  },
  {
    key: "wave_mismatch",
    label: "Wave invoice mismatch",
    hint: "Paid on the order but the Wave invoice is not marked paid.",
    tone: "urgent",
    where: {
      ...paymentStatusIs("paid"),
      invoiceStatus: { in: WAVE_MISMATCH_INVOICE_STATUSES },
    },
  },
  {
    key: "on_hold",
    label: "On hold",
    hint: "Paused jobs waiting to resume or be cancelled.",
    tone: "warning",
    where: jobStatusIs("on_hold"),
  },
  {
    key: "failed_payment",
    label: "Failed payment",
    hint: "Payment attempt failed; the order is still unpaid.",
    tone: "urgent",
    where: paymentStatusIs("failed"),
  },
];

/**
 * Attention queue definitions in display order. Each entry carries the `where`
 * used for its count query and the `href` serialized from that same `where`,
 * so the badge and the Orders list it opens always agree.
 */
export const ATTENTION_BUCKETS: readonly AttentionBucket[] =
  ATTENTION_BUCKET_SPECS.map((spec) => ({
    ...spec,
    href: ordersListHref(spec.where),
  }));

// ---------------------------------------------------------------------------
// Ops health
// ---------------------------------------------------------------------------

export type RecentOrderRow = {
  id: number | string;
  orderNumber: string | null;
  clientName: string | null;
  channel: OrderChannel;
  jobStatus: JobStatus;
  paymentStatus: PaymentStatus;
  invoiceStatus: InvoiceStatus;
  total: number;
  createdAt: string;
};

/** A price refresh is stale once it is older than cadence × this factor. */
export const PRICE_REFRESH_STALE_FACTOR = 1.5;

export type PriceRefreshHealth = {
  stale: boolean;
  ageHours: number | null;
  expectedDays: number;
  thresholdDays: number;
  lastRefreshAt: string | null;
};

/** Parse the pricing global's `priceRefreshDays` select value (default 1). */
export function normalizePriceRefreshDays(
  value: string | number | null | undefined
): number {
  const parsed = typeof value === "number" ? value : Number(value ?? "");
  if (!Number.isFinite(parsed) || parsed <= 0) return 1;
  return parsed;
}

export function priceRefreshHealth(
  input: {
    lastPriceRefreshAt?: string | Date | null;
    priceRefreshDays?: string | number | null;
    now?: DateInput;
  } = {}
): PriceRefreshHealth {
  const now = toDate(input.now) ?? new Date();
  const expectedDays = normalizePriceRefreshDays(input.priceRefreshDays);
  const thresholdDays = expectedDays * PRICE_REFRESH_STALE_FACTOR;
  const last = toDate(input.lastPriceRefreshAt);

  if (!last) {
    return {
      stale: true,
      ageHours: null,
      expectedDays,
      thresholdDays,
      lastRefreshAt: null,
    };
  }

  const ageHours = Math.max(0, (now.getTime() - last.getTime()) / 3_600_000);
  return {
    stale: ageHours > thresholdDays * HOURS_PER_DAY,
    ageHours: Math.round(ageHours * 10) / 10,
    expectedDays,
    thresholdDays,
    lastRefreshAt: last.toISOString(),
  };
}

/** Cutoff before which a `product-prices` row's `fetchedAt` is stale. */
export function stalePriceCutoff(
  input: {
    priceRefreshDays?: string | number | null;
    now?: DateInput;
  } = {}
): Date {
  const now = toDate(input.now) ?? new Date();
  const days = normalizePriceRefreshDays(input.priceRefreshDays);
  return new Date(now.getTime() - days * DAY_MS);
}

/** Human-friendly elapsed age, e.g. `just now`, `5m ago`, `3h ago`, `2d ago`. */
export function formatElapsedAge(
  from: string | Date | null | undefined,
  now: DateInput = new Date()
): string {
  const date = toDate(from);
  if (!date) return "never";
  const nowDate = toDate(now) ?? new Date();
  const diffMs = nowDate.getTime() - date.getTime();
  if (diffMs < 60_000) return "just now";
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

export type OpsHealth = {
  priceRefresh: PriceRefreshHealth | null;
  /** True when the batched refresh left a continuation cursor behind. */
  priceRefreshCursorActive: boolean;
  stalePriceRows: number | null;
  pendingUploads: number | null;
  activeProducts: number | null;
  lastWaveStatusSyncedAt: string | null;
  waveSyncAge: string;
};

export type OpsHealthInputs = {
  /** Pricing global fields, or null when the pricing read failed. */
  pricing: {
    lastPriceRefreshAt?: string | null;
    priceRefreshDays?: string | number | null;
    priceRefreshCursor?: string | null;
  } | null;
  stalePriceRows: number | null;
  pendingUploads: number | null;
  activeProducts: number | null;
  lastWaveStatusSyncedAt: string | null;
  now?: DateInput;
};

export function buildOpsHealth(inputs: OpsHealthInputs): OpsHealth {
  const now = toDate(inputs.now) ?? new Date();
  const lastWaveSync = toDate(inputs.lastWaveStatusSyncedAt);
  return {
    priceRefresh: inputs.pricing
      ? priceRefreshHealth({
          lastPriceRefreshAt: inputs.pricing.lastPriceRefreshAt,
          priceRefreshDays: inputs.pricing.priceRefreshDays,
          now,
        })
      : null,
    priceRefreshCursorActive:
      typeof inputs.pricing?.priceRefreshCursor === "string" &&
      inputs.pricing.priceRefreshCursor.trim() !== "",
    stalePriceRows: inputs.stalePriceRows,
    pendingUploads: inputs.pendingUploads,
    activeProducts: inputs.activeProducts,
    lastWaveStatusSyncedAt: lastWaveSync ? lastWaveSync.toISOString() : null,
    waveSyncAge: formatElapsedAge(lastWaveSync, now),
  };
}
