import { authenticateOperator, getPrintFileById } from "@/lib/payload-data";
import { isStorefrontEnabled } from "@/lib/storefront";
import { localStorageRoot, resolveUploadDriver } from "@/lib/upload-storage";
import { isValidStorageKey } from "@/lib/uploads";
import fs from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";

function error(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

function sanitizeHeaderValue(value: string): string {
  return value.replace(/[\r\n"]/g, "_");
}

/**
 * Authenticated operator download. Artwork is private — never a public URL —
 * so this route hands back a short-lived presigned S3/R2 GET (or streams the
 * local file in dev) only after verifying an operator session.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  if (!isStorefrontEnabled()) {
    return error("not found", 404);
  }

  const { id: idParam } = await params;
  const id = Number(idParam);
  if (!Number.isInteger(id) || id <= 0) {
    return error("not found", 404);
  }

  if (!(await authenticateOperator(request.headers))) {
    return error("unauthorized", 401);
  }

  const record = await getPrintFileById(id);
  if (!record) {
    return error("not found", 404);
  }

  const driver = resolveUploadDriver();
  if (!driver) {
    return error("artwork storage is currently unavailable", 503);
  }

  if (driver.kind === "s3") {
    const url = await driver.createDownloadUrl(record.filename);
    if (!url) {
      return error("could not generate a download link", 503);
    }
    return NextResponse.redirect(new URL(url, request.url).toString());
  }

  const root = path.resolve(localStorageRoot());
  if (!isValidStorageKey(record.filename)) {
    return error("not found", 404);
  }
  const filePath = path.resolve(root, record.filename);
  if (filePath !== root && !filePath.startsWith(root + path.sep)) {
    return error("not found", 404);
  }
  const bytes = await fs.readFile(filePath).catch(() => null);
  if (!bytes) {
    return error("not found", 404);
  }
  const name = sanitizeHeaderValue(record.displayName ?? record.filename);
  return new NextResponse(bytes, {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `attachment; filename="${name}"`,
      "content-length": String(bytes.byteLength),
    },
  });
}
