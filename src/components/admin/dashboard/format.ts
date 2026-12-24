import {
  DASHBOARD_TIME_ZONE,
  formatElapsedAge,
} from "@/lib/admin/dashboard-stats";

/**
 * Display formatters shared by the operator-dashboard sections. All calendar
 * days are `America/Toronto` day keys from `dashboard-stats.ts`.
 */

const currencyFormatter = new Intl.NumberFormat("en-CA", {
  style: "currency",
  currency: "CAD",
});

const countFormatter = new Intl.NumberFormat("en-CA");

const shortDayFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "UTC",
  month: "short",
  day: "numeric",
});

const longDateFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: DASHBOARD_TIME_ZONE,
  dateStyle: "long",
});

const longDayFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "UTC",
  weekday: "short",
  month: "short",
  day: "numeric",
  year: "numeric",
});

/** `$150.00`; an em dash when the value is missing. */
export function formatCurrency(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "—";
  return currencyFormatter.format(value);
}

/** `1,234`; an em dash when the value is missing (failed count query). */
export function formatCount(value: number | null | undefined): string {
  if (value == null) return "—";
  return countFormatter.format(value);
}

/** `2026-01-15` (Toronto day key) -> `Jan 15`. */
export function formatDayShort(day: string): string {
  const date = new Date(`${day}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return day;
  return shortDayFormatter.format(date);
}

/** `2026-01-15` (Toronto day key) -> `Thu, Jan 15, 2026`. */
export function formatDayLong(day: string): string {
  const date = new Date(`${day}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return day;
  return longDayFormatter.format(date);
}

/** Today's date in the print shop's timezone, e.g. `January 15, 2026`. */
export function formatTorontoDate(value: string | Date): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return longDateFormatter.format(date);
}

/** Relative elapsed age, e.g. `5m ago` / `3h ago` / `never`. */
export function formatRelativeTime(
  value: string | Date | null | undefined,
  now: string | Date = new Date()
): string {
  return formatElapsedAge(value, now);
}
