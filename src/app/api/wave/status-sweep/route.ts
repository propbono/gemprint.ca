import { timingSafeEqual } from "node:crypto";
import { isWaveEnabled } from "@/lib/wave/client";
import { sweepWaveInvoiceStatuses } from "@/lib/wave/service";
import { NextResponse } from "next/server";

function error(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * Automatic Wave invoice status sweep. A Vercel cron invokes this daily
 * (see `vercel.json`; Hobby plans only allow daily crons): it polls a small,
 * bounded batch of orders that carry a
 * `waveInvoiceId` and a non-terminal `invoiceStatus` (terminal `PAID` /
 * `OVERPAID` orders are never re-polled) and mirrors Wave's real invoice
 * status back onto the order. Per-order Wave failures are counted, never
 * aborting the batch.
 *
 * The route is not public — it requires the `Authorization: Bearer
 * <CRON_SECRET>` header Vercel attaches to cron requests, and it 404s when
 * Wave invoicing is switched off or unconfigured (no Wave call is made).
 */
export async function GET(request: Request) {
  if (!isWaveEnabled()) {
    return error("not found", 404);
  }

  const expected = process.env.CRON_SECRET;
  if (!expected) {
    return error("not found", 404);
  }
  const authorization = request.headers.get("authorization") ?? "";
  const bearer = authorization.startsWith("Bearer ")
    ? authorization.slice("Bearer ".length)
    : "";
  if (!safeEqual(bearer, expected)) {
    return error("unauthorized", 401);
  }

  try {
    const result = await sweepWaveInvoiceStatuses();
    if (!result.active) {
      return error("not found", 404);
    }
    return NextResponse.json({
      checked: result.checked,
      updated: result.updated,
      errors: result.errors,
    });
  } catch {
    return error("could not sweep Wave invoice statuses", 503);
  }
}
