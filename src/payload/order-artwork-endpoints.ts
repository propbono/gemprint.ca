import type { Endpoint } from "payload";
import {
  MAX_UPLOAD_BYTES,
  PDF_MIME_TYPE,
  generateStorageKey,
  isPdfMagicBytes,
  sanitizeArtworkDisplayName,
  validateFinalize,
  validateUploadInit,
} from "@/lib/uploads";
import type {
  PendingUploadStatus,
  ReservePendingUploadResult,
} from "@/lib/upload-pending";
import { resolvePendingUploadConfig } from "@/lib/upload-limits";
import {
  createUploadSessionToken,
  resolveUploadSessionSecret,
  verifyUploadSessionToken,
} from "@/lib/upload-session";
import {
  resolveUploadDriver,
  type UploadVerifyResult,
} from "@/lib/upload-storage";
import { isAdminOrOperator } from "./access";

/**
 * Operator-only direct-to-storage artwork upload for the manual-order form.
 *
 * `POST /api/orders/artwork-upload/init` accepts `{ fileName, contentType,
 * size }` and returns a short-lived upload URL the browser PUTs the PDF
 * straight to (a presigned S3/R2 URL, or the local-disk route in dev), plus a
 * signed session token and the private storage key.
 *
 * `POST /api/orders/artwork-upload/finalize` accepts `{ key, fileName, size,
 * token }`, verifies the session token, checks the stored object's real size
 * against the 64 MB cap and the declared size plus its real `%PDF-` magic
 * bytes, creates the `print-files` metadata record and returns
 * `{ ok, id, displayName }` so the admin items UI can attach it to the row's
 * `printFile` relationship immediately.
 *
 * This mirrors the customer direct-upload flow (`init` + browser PUT +
 * `finalize`) so the PDF bytes never pass through a function body — Vercel
 * caps request bodies at ~4.5 MB, so a 64 MB print-ready PDF cannot be POSTed
 * through the app. It reuses the same storage driver, validation helpers,
 * session tokens and DB-backed pending-upload reservation (so the stale-object
 * sweep also reclaims abandoned operator uploads), never accepts a client
 * path/key, and never logs the storage key. Guarded by `isAdminOrOperator`;
 * anonymous and customer sessions get 401.
 */

function unauthorized(): Response {
  return Response.json({ ok: false, message: "Unauthorized" }, { status: 401 });
}

function badRequest(message: string): Response {
  return Response.json({ ok: false, message }, { status: 400 });
}

function unavailable(message: string): Response {
  return Response.json({ ok: false, message }, { status: 503 });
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

function operatorClientKey(user: unknown): string {
  const id = operatorIdOf(user);
  return id != null ? `operator:${id}` : "operator";
}

/**
 * Lazy import keeps the DB-backed pending-upload helper (which imports
 * `payload.config`) out of the static Orders → endpoint → config cycle, the
 * same pattern used by the quote and Wave endpoints.
 */
async function loadUploadPending() {
  return import("@/lib/upload-pending");
}

type ParsedJsonBody =
  | { ok: true; value: unknown }
  | { ok: false; response: Response };

async function parseJsonBody(req: unknown): Promise<ParsedJsonBody> {
  const jsonFn = (req as { json?: () => Promise<unknown> }).json;
  if (typeof jsonFn !== "function") {
    return { ok: false, response: badRequest("Invalid request body") };
  }
  try {
    return { ok: true, value: await jsonFn.call(req) };
  } catch {
    return { ok: false, response: badRequest("Invalid request body") };
  }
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
    path: "/artwork-upload/init",
    handler: async (req) => {
      if (!isAdminOrOperator({ req })) return unauthorized();

      const parsed = await parseJsonBody(req);
      if (!parsed.ok) return parsed.response;
      const validated = validateUploadInit(parsed.value);
      if (!validated.ok) return badRequest(validated.error);

      const driver = resolveUploadDriver();
      if (!driver) {
        return unavailable("artwork upload is currently unavailable");
      }

      const key = generateStorageKey();
      const expiresAt = Date.now() + resolvePendingUploadConfig().ttlMs;
      const { reservePendingUpload, releasePendingUpload } =
        await loadUploadPending();

      let reservation: ReservePendingUploadResult;
      try {
        reservation = await reservePendingUpload(
          operatorClientKey(req.user),
          key,
          expiresAt
        );
      } catch {
        return unavailable("artwork upload is currently unavailable");
      }
      if (!reservation.allowed) {
        return Response.json(
          {
            ok: false,
            message:
              "too many pending uploads — finalize or wait before starting another",
          },
          { status: 429 }
        );
      }

      let url: string;
      try {
        ({ url } = await driver.init(key, {
          contentType: PDF_MIME_TYPE,
          size: validated.size,
        }));
      } catch {
        await releasePendingUpload(key).catch(() => undefined);
        return unavailable("artwork upload is currently unavailable");
      }

      const token = createUploadSessionToken(
        key,
        expiresAt,
        resolveUploadSessionSecret()
      );

      return Response.json({ ok: true, url, key, token });
    },
  },
  {
    method: "post",
    path: "/artwork-upload/finalize",
    handler: async (req) => {
      if (!isAdminOrOperator({ req })) return unauthorized();

      const parsed = await parseJsonBody(req);
      if (!parsed.ok) return parsed.response;
      const validated = validateFinalize(parsed.value);
      if (!validated.ok) return badRequest(validated.error);

      const driver = resolveUploadDriver();
      if (!driver) {
        return unavailable("artwork upload is currently unavailable");
      }

      const {
        getPendingUploadStatus,
        promotePendingUpload,
        releasePendingUpload,
        demotePendingUpload,
      } = await loadUploadPending();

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
        return Response.json(
          { ok: false, message: "invalid upload token" },
          { status: 401 }
        );
      }
      if (session === "expired") {
        await cleanup();
        await release();
        return Response.json(
          { ok: false, message: "upload session expired" },
          { status: 410 }
        );
      }

      let verified: UploadVerifyResult | null;
      try {
        verified = await driver.verify(validated.key);
      } catch {
        return unavailable("could not verify the uploaded file");
      }
      if (!verified) {
        return Response.json(
          { ok: false, message: "uploaded file not found" },
          { status: 404 }
        );
      }

      // The stored object's actual size is authoritative — a client can lie in
      // the presigned PUT (Content-Length is not enforced by every S3-compatible
      // backend), so an oversize object is rejected and cleaned up here.
      if (verified.size > MAX_UPLOAD_BYTES) {
        await cleanup();
        await release();
        return Response.json(
          { ok: false, message: "uploaded file exceeds the 64 MB limit" },
          { status: 413 }
        );
      }
      if (verified.size !== validated.size) {
        await cleanup();
        await release();
        return badRequest("uploaded file size does not match");
      }
      if (!isPdfMagicBytes(verified.head)) {
        await cleanup();
        await release();
        return badRequest("uploaded file is not a valid PDF");
      }

      // Promote the pending record to `ready` before writing the print-file
      // record so the sweep can never delete a finalized object on a
      // failed/partial finalize.
      try {
        await promotePendingUpload(validated.key);
      } catch {
        return unavailable("could not finalize the uploaded file");
      }

      const displayName = sanitizeArtworkDisplayName(validated.fileName);
      const created = await recordPrintFile(req, {
        key: validated.key,
        displayName,
        filesize: verified.size,
        storageProvider: driver.kind === "s3" ? "s3" : "local",
      });
      if (!created) {
        await demotePendingUpload(validated.key).catch(() => undefined);
        return unavailable("could not record the uploaded file");
      }

      await release();

      return Response.json({
        ok: true,
        id: created.id,
        displayName,
      });
    },
  },
];
