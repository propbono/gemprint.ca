import { isStorefrontEnabled } from "@/lib/storefront";
import { localStorageRoot, resolveUploadDriver } from "@/lib/upload-storage";
import {
  MAX_UPLOAD_BYTES,
  PDF_MIME_TYPE,
  isValidStorageKey,
} from "@/lib/uploads";
import fs from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";

function error(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

/**
 * Dev/test destination for the local storage driver. The browser PUTs the PDF
 * bytes here instead of to a presigned S3 URL; the app writes them straight to
 * `media/print-files/<key>` and enforces the same PDF + 64 MB limits.
 */
export async function PUT(
  request: Request,
  { params }: { params: Promise<{ key: string[] }> }
) {
  if (!isStorefrontEnabled()) {
    return error("not found", 404);
  }

  const driver = resolveUploadDriver();
  if (!driver || driver.kind !== "local") {
    return error("not found", 404);
  }

  const { key: segments } = await params;
  const key = segments.join("/");
  if (!isValidStorageKey(key)) {
    return error("invalid storage key", 400);
  }

  const contentType = request.headers.get("content-type") ?? "";
  if (contentType !== PDF_MIME_TYPE) {
    return error("only PDF artwork is accepted", 415);
  }

  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_UPLOAD_BYTES) {
    return error("file exceeds the 64 MB limit", 413);
  }

  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length === 0 || bytes.length > MAX_UPLOAD_BYTES) {
    return error("file exceeds the 64 MB limit", 413);
  }

  const filePath = path.join(localStorageRoot(), key);
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, bytes);

  return NextResponse.json({ ok: true });
}
