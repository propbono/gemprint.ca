import { extractClientIp } from "@/lib/rate-limit";
import { isStorefrontEnabled } from "@/lib/storefront";
import {
  checkUploadInitRateLimit,
  resolvePendingUploadConfig,
} from "@/lib/upload-limits";
import {
  type ReservePendingUploadResult,
  releasePendingUpload,
  reservePendingUpload,
} from "@/lib/upload-pending";
import {
  createUploadSessionToken,
  resolveUploadSessionSecret,
} from "@/lib/upload-session";
import { resolveUploadDriver } from "@/lib/upload-storage";
import { generateStorageKey, validateUploadInit } from "@/lib/uploads";
import { NextResponse } from "next/server";

function error(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

function tooManyRequests(retryAfterSeconds: number, message: string) {
  return NextResponse.json(
    { error: message },
    {
      status: 429,
      headers: { "Retry-After": String(retryAfterSeconds) },
    }
  );
}

/**
 * Step 1 of the direct-to-storage upload. Validates the declared type/size and
 * returns the URL the browser must PUT the PDF to (a presigned S3/R2 URL with a
 * short 10-minute expiry, or the local-disk route in dev), plus the storage key
 * for `finalize`.
 *
 * The file bytes never pass through this endpoint — that is the point: Vercel
 * caps function request bodies at ~4.5 MB, so a 64 MB PDF cannot be POSTed.
 *
 * This endpoint is public (flag-gated only), so it is throttled per client IP
 * and capped per IP on outstanding never-finalized uploads — otherwise a caller
 * could loop on `init` and park unlimited 64 MB objects in storage. The quota
 * is DB-backed (`upload-pending.ts`) so it holds across serverless instances;
 * see `src/lib/upload-limits.ts` for the rate limit.
 */
export async function POST(request: Request) {
  if (!isStorefrontEnabled()) {
    return error("not found", 404);
  }

  // Throttle before parsing so malformed floods are limited too.
  const clientKey = extractClientIp(request.headers);
  const rateLimit = checkUploadInitRateLimit(clientKey);
  if (!rateLimit.allowed) {
    return tooManyRequests(rateLimit.retryAfterSeconds, "too many requests");
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return error("request body must be valid JSON", 400);
  }

  const validated = validateUploadInit(body);
  if (!validated.ok) {
    return error(validated.error, 400);
  }

  const driver = resolveUploadDriver();
  if (!driver) {
    return NextResponse.json(
      {
        error: "artwork upload is currently unavailable",
        unavailable: true,
        guidance:
          "Please email your artwork to orders@gemprint.ca instead — we'll match it to your order.",
      },
      { status: 503 }
    );
  }

  const key = generateStorageKey();
  const expiresAt = Date.now() + resolvePendingUploadConfig().ttlMs;

  let reservation: ReservePendingUploadResult;
  try {
    reservation = await reservePendingUpload(clientKey, key, expiresAt);
  } catch {
    return error("artwork upload is currently unavailable", 503);
  }
  if (!reservation.allowed) {
    return tooManyRequests(
      reservation.retryAfterSeconds,
      "too many pending uploads — finalize or wait before starting another"
    );
  }

  let url: string;
  try {
    ({ url } = await driver.init(key, {
      contentType: validated.contentType,
      size: validated.size,
    }));
  } catch {
    await releasePendingUpload(key).catch(() => undefined);
    return error("artwork upload is currently unavailable", 503);
  }

  const token = createUploadSessionToken(
    key,
    expiresAt,
    resolveUploadSessionSecret()
  );

  return NextResponse.json({ url, key, token, provider: driver.kind });
}
