import { createPrintFileRecord } from "@/lib/payload-data";
import { extractClientIp } from "@/lib/rate-limit";
import { isStorefrontEnabled } from "@/lib/storefront";
import { checkUploadFinalizeRateLimit } from "@/lib/upload-limits";
import {
  demotePendingUpload,
  getPendingUploadStatus,
  promotePendingUpload,
  releasePendingUpload,
  type PendingUploadStatus,
} from "@/lib/upload-pending";
import {
  resolveUploadSessionSecret,
  verifyUploadSessionToken,
} from "@/lib/upload-session";
import {
  resolveUploadDriver,
  type UploadVerifyResult,
} from "@/lib/upload-storage";
import { generateClaimToken, hashClaimToken } from "@/lib/upload-token";
import {
  MAX_UPLOAD_BYTES,
  isPdfMagicBytes,
  validateFinalize,
} from "@/lib/uploads";
import { NextResponse } from "next/server";

function error(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

function tooManyRequests(retryAfterSeconds: number) {
  return NextResponse.json(
    { error: "too many requests" },
    {
      status: 429,
      headers: { "Retry-After": String(retryAfterSeconds) },
    }
  );
}

/**
 * Step 3 of the direct-to-storage upload. Verifies the object actually exists,
 * checks its real stored size against the 64 MB cap and the declared size,
 * checks the PDF magic bytes server-side — not just the declared MIME — and
 * records the metadata in the `print-files` collection. Returns the record id +
 * display name plus a random ownership token the caller must keep to attach the
 * file at checkout; the key and URL stay private.
 *
 * The client's declared `size` is never trusted on its own: the stored object's
 * actual size (from the driver) is authoritative, and an object over the cap or
 * that fails verification is deleted when the driver supports it and never
 * gets a print-file record.
 */
export async function POST(request: Request) {
  if (!isStorefrontEnabled()) {
    return error("not found", 404);
  }

  // Throttle before parsing so malformed floods are limited too.
  const rateLimit = checkUploadFinalizeRateLimit(
    extractClientIp(request.headers)
  );
  if (!rateLimit.allowed) {
    return tooManyRequests(rateLimit.retryAfterSeconds);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return error("request body must be valid JSON", 400);
  }

  const validated = validateFinalize(body);
  if (!validated.ok) {
    return error(validated.error, 400);
  }

  const driver = resolveUploadDriver();
  if (!driver) {
    return error("artwork upload is currently unavailable", 503);
  }

  const cleanup = async (): Promise<void> => {
    if (!driver.delete) return;
    let status: PendingUploadStatus;
    try {
      status = await getPendingUploadStatus(validated.key);
    } catch {
      return;
    }
    if (status !== "pending") return;
    await driver.delete(validated.key).catch(() => undefined);
  };

  const release = async (): Promise<void> => {
    await releasePendingUpload(validated.key).catch(() => undefined);
  };

  const session = verifyUploadSessionToken(
    validated.token,
    validated.key,
    Date.now(),
    resolveUploadSessionSecret()
  );
  if (session === "invalid") {
    return error("invalid upload token", 401);
  }
  if (session === "expired") {
    await cleanup();
    await release();
    return error("upload session expired", 410);
  }

  let verified: UploadVerifyResult | null;
  try {
    verified = await driver.verify(validated.key);
  } catch {
    return error("could not verify the uploaded file", 503);
  }
  if (!verified) {
    await release();
    return error("uploaded file not found", 404);
  }

  // The stored object's actual size is authoritative — a client can lie in the
  // presigned PUT (Content-Length is not enforced by every S3-compatible
  // backend), so an oversize object is rejected and cleaned up here.
  if (verified.size > MAX_UPLOAD_BYTES) {
    await cleanup();
    await release();
    return error("uploaded file exceeds the 64 MB limit", 413);
  }
  if (verified.size !== validated.size) {
    await cleanup();
    await release();
    return error("uploaded file size does not match", 400);
  }
  if (!isPdfMagicBytes(verified.head)) {
    await cleanup();
    await release();
    return error("uploaded file is not a valid PDF", 400);
  }

  // Promote the pending record to `ready` before writing the print-file record
  // so the sweep can never delete a finalized object on a failed/partial
  // finalize. If this fails, leave the object in place for a retry within TTL.
  try {
    await promotePendingUpload(validated.key);
  } catch {
    return error("could not finalize the uploaded file", 503);
  }

  const uploadToken = generateClaimToken();
  const record = await createPrintFileRecord({
    key: validated.key,
    displayName: validated.fileName,
    size: verified.size,
    provider: driver.kind === "s3" ? "s3" : "local",
    claimToken: hashClaimToken(uploadToken),
  });
  if (!record) {
    await demotePendingUpload(validated.key).catch(() => undefined);
    return error("could not record the uploaded file", 503);
  }

  await release();

  return NextResponse.json({
    id: record.id,
    displayName: validated.fileName,
    uploadToken,
  });
}
