import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";

import { getExistingPrintFileKeys } from "@/lib/payload-data";
import { isStorefrontEnabled } from "@/lib/storefront";
import { resolvePendingUploadConfig } from "@/lib/upload-limits";
import { resolveUploadDriver } from "@/lib/upload-storage";
import { isValidStorageKey } from "@/lib/uploads";

function error(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

/** Cap deletions per run so a misconfigured sweep cannot cascade in one pass. */
const MAX_DELETIONS_PER_SWEEP = 1000;

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * Cross-instance cleanup for abandoned uploads. A Vercel cron invokes this on
 * a schedule (see `vercel.json`); it lists every stored object under
 * `print-files/` and deletes those whose upload session has lapsed without a
 * matching `print-files` record. This closes the parking leak that lazy,
 * instance-local pruning cannot: an attacker who uploads and abandons a 64 MB
 * object leaves nothing for a later request on the same instance to clean up.
 *
 * Finalized artwork is safe: a successfully finalized upload always has a
 * `print-files` record, and those keys are skipped. The route is not public —
 * it requires the `Authorization: Bearer <CRON_SECRET>` header Vercel attaches
 * to cron requests.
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

  const { ttlMs } = resolvePendingUploadConfig();
  const cutoff = Date.now() - ttlMs;
  const listed = await driver.listKeys("print-files/");
  const staleKeys = listed
    .filter((entry) => isValidStorageKey(entry.key))
    .filter((entry) => entry.lastModified > 0 && entry.lastModified < cutoff)
    .map((entry) => entry.key);

  const finalized = await getExistingPrintFileKeys(staleKeys);
  if (finalized === null) {
    return error("could not verify finalized uploads", 503);
  }

  let deleted = 0;
  for (const key of staleKeys) {
    if (finalized.has(key)) continue;
    if (deleted >= MAX_DELETIONS_PER_SWEEP) break;
    if (driver.delete) {
      await driver.delete(key).catch(() => undefined);
      deleted += 1;
    }
  }

  return NextResponse.json({ deleted, scanned: listed.length });
}
