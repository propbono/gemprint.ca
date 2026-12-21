import { createPrintFileRecord } from "@/lib/payload-data";
import { isStorefrontEnabled } from "@/lib/storefront";
import { generateClaimToken, hashClaimToken } from "@/lib/upload-token";
import { resolveUploadDriver } from "@/lib/upload-storage";
import { isPdfMagicBytes, validateFinalize } from "@/lib/uploads";
import { NextResponse } from "next/server";

function error(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

/**
 * Step 3 of the direct-to-storage upload. Verifies the object actually exists
 * (and its size matches what the client declared), checks the PDF magic bytes
 * server-side — not just the declared MIME — and records the metadata in the
 * `print-files` collection. Returns the record id + display name plus a random
 * ownership token the caller must keep to attach the file at checkout; the key
 * and URL stay private.
 */
export async function POST(request: Request) {
  if (!isStorefrontEnabled()) {
    return error("not found", 404);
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

  const verified = await driver.verify(validated.key);
  if (!verified) {
    return error("uploaded file not found", 404);
  }
  if (verified.size !== validated.size) {
    return error("uploaded file size does not match", 400);
  }
  if (!isPdfMagicBytes(verified.head)) {
    return error("uploaded file is not a valid PDF", 400);
  }

  const uploadToken = generateClaimToken();
  const record = await createPrintFileRecord({
    key: validated.key,
    displayName: validated.fileName,
    size: validated.size,
    provider: driver.kind === "s3" ? "s3" : "local",
    claimToken: hashClaimToken(uploadToken),
  });
  if (!record) {
    return error("could not record the uploaded file", 503);
  }

  return NextResponse.json({
    id: record.id,
    displayName: validated.fileName,
    uploadToken,
  });
}
