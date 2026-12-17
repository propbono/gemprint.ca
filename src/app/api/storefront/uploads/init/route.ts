import { isStorefrontEnabled } from "@/lib/storefront";
import { resolveUploadDriver } from "@/lib/upload-storage";
import { generateStorageKey, validateUploadInit } from "@/lib/uploads";
import { NextResponse } from "next/server";

function error(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

/**
 * Step 1 of the direct-to-storage upload. Validates the declared type/size and
 * returns the URL the browser must PUT the PDF to (a presigned S3/R2 URL, or
 * the local-disk route in dev), plus the storage key for `finalize`.
 *
 * The file bytes never pass through this endpoint — that is the point: Vercel
 * caps function request bodies at ~4.5 MB, so a 64 MB PDF cannot be POSTed.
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
  const { url } = await driver.init(key, {
    contentType: validated.contentType,
    size: validated.size,
  });

  return NextResponse.json({ url, key, provider: driver.kind });
}
