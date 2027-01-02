import { timingSafeEqual } from "node:crypto";
import { refreshProductPrices } from "@/lib/prices/refresh";
import { NextResponse } from "next/server";

/** Vercel Hobby max function duration; the refresh budget stays well below it. */
export const maxDuration = 60;

function error(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * SinaLite price-cache refresh endpoint — dormant without the scheduled cron
 * (removed from `vercel.json`; prices now self-heal on demand when a stale row
 * is quoted). Kept CRON_SECRET-protected for manual/operator use: the run
 * respects the `pricing` global's `priceRefreshDays` cadence (1 / 3 / 7 days)
 * and returns `{ skipped: true }` when no refresh is due. Runs are batched
 * (~30s budget + `priceRefreshCursor` / `priceFromCursor`), comfortably inside
 * `maxDuration = 60`.
 *
 * Force is deliberately NOT exposed here (no `?force=1` query param) — a run
 * only proceeds when due according to `priceRefreshDays`. It requires the
 * `Authorization: Bearer <CRON_SECRET>` header (previously attached by Vercel
 * cron requests); wrong/missing header or an unconfigured secret returns 401.
 */
export async function GET(request: Request) {
  const expected = process.env.CRON_SECRET;
  if (!expected) {
    return error("unauthorized", 401);
  }
  const authorization = request.headers.get("authorization") ?? "";
  const bearer = authorization.startsWith("Bearer ")
    ? authorization.slice("Bearer ".length)
    : "";
  if (!safeEqual(bearer, expected)) {
    return error("unauthorized", 401);
  }

  try {
    const result = await refreshProductPrices();
    return NextResponse.json(result);
  } catch {
    return error("could not refresh prices", 503);
  }
}
