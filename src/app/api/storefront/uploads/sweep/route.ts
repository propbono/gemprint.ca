import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";

import { isStorefrontEnabled } from "@/lib/storefront";
import {
  MAX_SWEEP_DELETIONS,
  deletePendingUploadRows,
  findExpiredPendingUploadKeys,
} from "@/lib/upload-pending";
import { resolveUploadDriver } from "@/lib/upload-storage";

function error(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * Cross-instance cleanup for abandoned uploads. A Vercel cron invokes this on
 * a schedule (see `vercel.json`). It reads the DB-backed pending-upload records
 * and deletes the stored object for every expired `pending` record, then
 * removes those records — a `ready` record means the upload was finalized, so
 * its object is never swept. Because the source of truth is Postgres (not a
 * bucket listing or a process-local Map), the cleanup agrees across serverless
 * instances.
 *
 * The route is not public — it requires the `Authorization: Bearer <CRON_SECRET>`
 * header Vercel attaches to cron requests.
 */
export async function GET(request: Request) {
  if (!isStorefrontEnabled()) {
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

  const driver = resolveUploadDriver();
  if (!driver) {
    return error("artwork storage is currently unavailable", 503);
  }

  let expiredKeys: string[];
  try {
    expiredKeys = await findExpiredPendingUploadKeys(
      Date.now(),
      MAX_SWEEP_DELETIONS
    );
  } catch {
    return error("could not query pending uploads", 503);
  }

  let deleted = 0;
  const confirmedKeys: string[] = [];
  for (const key of expiredKeys) {
    if (!driver.delete) continue;
    try {
      await driver.delete(key);
      confirmedKeys.push(key);
      deleted += 1;
    } catch {
      // Leave the record in place so a later sweep retries the deletion.
    }
  }

  try {
    await deletePendingUploadRows(confirmedKeys);
  } catch {
    return error("could not clean up pending uploads", 503);
  }

  return NextResponse.json({ deleted, scanned: expiredKeys.length });
}
