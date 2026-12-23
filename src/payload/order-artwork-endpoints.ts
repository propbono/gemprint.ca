import type { Endpoint } from "payload";
import {
  MAX_UPLOAD_BYTES,
  PDF_MIME_TYPE,
  generateStorageKey,
  isPdfMagicBytes,
  sanitizeArtworkDisplayName,
} from "@/lib/uploads";
import { resolveUploadDriver } from "@/lib/upload-storage";
import { isAdminOrOperator } from "./access";

/**
 * Operator-only server-side artwork upload for the manual-order form.
 *
 * `POST /api/orders/artwork-upload` accepts `multipart/form-data` with the
 * picked PDF in the `file` field. It validates the declared MIME type, size
 * and real PDF magic bytes, writes the bytes through the configured storage
 * driver (S3/R2 or local `media/print-files`) under a server-generated private
 * key, creates the `print-files` metadata record and returns
 * `{ ok: true, id, displayName }` so the admin items UI can attach it to the
 * row's `printFile` relationship immediately.
 *
 * This is the operator counterpart to the customer direct-upload flow: it
 * reuses the same storage driver and validation helpers, never accepts a
 * client path/key, and never logs the storage key. Guarded by
 * `isAdminOrOperator`; anonymous and customer sessions get 401.
 */

type UploadFile = {
  name: string;
  type: string;
  size: number;
  arrayBuffer: () => Promise<ArrayBuffer>;
};

function unauthorized(): Response {
  return Response.json({ ok: false, message: "Unauthorized" }, { status: 401 });
}

function badRequest(message: string): Response {
  return Response.json({ ok: false, message }, { status: 400 });
}

function unavailable(message: string): Response {
  return Response.json({ ok: false, message }, { status: 503 });
}

function asUploadFile(value: unknown): UploadFile | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Record<string, unknown>;
  if (typeof candidate.arrayBuffer !== "function") return null;
  const size = Number(candidate.size);
  return {
    name: typeof candidate.name === "string" ? candidate.name : "",
    type: typeof candidate.type === "string" ? candidate.type : "",
    size: Number.isFinite(size) ? size : 0,
    arrayBuffer: () =>
      (candidate.arrayBuffer as () => Promise<ArrayBuffer>).call(candidate),
  };
}

function operatorIdOf(user: unknown): number | null {
  if (!user || typeof user !== "object") return null;
  const raw = (user as { id?: unknown }).id;
  if (typeof raw === "number" && Number.isInteger(raw)) return raw;
  if (typeof raw === "string" && raw.trim() !== "") {
    const parsed = Number(raw);
    if (Number.isInteger(parsed)) return parsed;
  }
  return null;
}

type ParsedUpload =
  | { ok: true; file: UploadFile }
  | { ok: false; response: Response };

async function parseUploadRequest(req: unknown): Promise<ParsedUpload> {
  const formDataFn = (req as { formData?: () => Promise<FormData> }).formData;
  if (typeof formDataFn !== "function") {
    return {
      ok: false,
      response: badRequest("Expected a multipart/form-data request"),
    };
  }
  let form: FormData;
  try {
    form = await formDataFn.call(req);
  } catch {
    return {
      ok: false,
      response: badRequest("Expected a multipart/form-data request"),
    };
  }
  const file = asUploadFile(form.get("file"));
  if (!file) {
    return {
      ok: false,
      response: badRequest("No artwork file was provided"),
    };
  }
  return { ok: true, file };
}

type ValidatedUpload =
  | { ok: true; bytes: Uint8Array; file: UploadFile }
  | { ok: false; response: Response };

async function validateUploadFile(file: UploadFile): Promise<ValidatedUpload> {
  if (file.type !== PDF_MIME_TYPE) {
    return {
      ok: false,
      response: badRequest("only PDF artwork is accepted"),
    };
  }
  if (file.size <= 0 || file.size > MAX_UPLOAD_BYTES) {
    return {
      ok: false,
      response: badRequest(
        `file must be between 1 byte and ${MAX_UPLOAD_BYTES} bytes`
      ),
    };
  }
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch {
    return {
      ok: false,
      response: badRequest("Could not read the uploaded file"),
    };
  }
  if (bytes.byteLength <= 0 || bytes.byteLength > MAX_UPLOAD_BYTES) {
    return {
      ok: false,
      response: badRequest(
        `file must be between 1 byte and ${MAX_UPLOAD_BYTES} bytes`
      ),
    };
  }
  if (bytes.byteLength !== file.size) {
    return {
      ok: false,
      response: badRequest("uploaded file size does not match"),
    };
  }
  if (!isPdfMagicBytes(bytes)) {
    return {
      ok: false,
      response: badRequest("uploaded file is not a valid PDF"),
    };
  }
  return { ok: true, bytes, file };
}

async function recordPrintFile(
  req: Parameters<Endpoint["handler"]>[0],
  input: {
    key: string;
    displayName: string;
    filesize: number;
    storageProvider: "local" | "s3";
  }
): Promise<{ id: number | string } | null> {
  const operatorId = operatorIdOf(req.user);
  try {
    return (await req.payload.create({
      collection: "print-files",
      data: {
        filename: input.key,
        displayName: input.displayName,
        mimeType: PDF_MIME_TYPE,
        filesize: input.filesize,
        storageProvider: input.storageProvider,
        ...(operatorId != null ? { uploadedBy: operatorId } : {}),
      },
      overrideAccess: true,
    })) as unknown as { id: number | string };
  } catch {
    return null;
  }
}

export const orderArtworkEndpoints: Endpoint[] = [
  {
    method: "post",
    path: "/artwork-upload",
    handler: async (req) => {
      if (!isAdminOrOperator({ req })) return unauthorized();

      const parsed = await parseUploadRequest(req);
      if (!parsed.ok) return parsed.response;
      const validated = await validateUploadFile(parsed.file);
      if (!validated.ok) return validated.response;

      const driver = resolveUploadDriver();
      if (!driver) {
        return unavailable("artwork upload is currently unavailable");
      }

      const displayName = sanitizeArtworkDisplayName(validated.file.name);
      const key = generateStorageKey();
      try {
        await driver.put(key, validated.bytes, {
          contentType: PDF_MIME_TYPE,
        });
      } catch {
        return unavailable("could not store the uploaded file");
      }

      const created = await recordPrintFile(req, {
        key,
        displayName,
        filesize: validated.bytes.byteLength,
        storageProvider: driver.kind === "s3" ? "s3" : "local",
      });
      if (!created) {
        await driver.delete?.(key).catch(() => undefined);
        return unavailable("could not record the uploaded file");
      }

      return Response.json({
        ok: true,
        id: created.id,
        displayName,
      });
    },
  },
];
