import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { hashClaimToken, verifyClaimToken } from "@/lib/upload-token";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { POST as finalizePost } from "./finalize/route";
import { POST as initPost } from "./init/route";
import { PUT as localPut } from "./local/[...key]/route";

vi.mock("@/lib/payload-data", () => ({
  createPrintFileRecord: vi.fn(async () => ({
    id: 123,
    displayName: "art.pdf",
  })),
}));

vi.mock("@/lib/upload-pending", () => ({
  MAX_SWEEP_DELETIONS: 1000,
  reservePendingUpload: vi.fn(async () => ({ allowed: true })),
  promotePendingUpload: vi.fn(async () => undefined),
  releasePendingUpload: vi.fn(async () => undefined),
  getPendingUploadStatus: vi.fn(async () => "pending"),
  demotePendingUpload: vi.fn(async () => undefined),
  findExpiredPendingUploadKeys: vi.fn(async () => []),
  deletePendingUploadRows: vi.fn(async () => undefined),
}));

import { createPrintFileRecord } from "@/lib/payload-data";

const PDF_BYTES = new Uint8Array([
  0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0x00,
]);

/**
 * Exercises the browser-facing upload pipeline end to end against the real
 * route handlers and the real local storage driver: init → direct PUT →
 * finalize (which verifies size + PDF magic bytes and records metadata).
 */
describe("storefront upload flow (local storage driver)", () => {
  let tempDir: string;

  beforeAll(async () => {
    vi.stubEnv("STOREFRONT_ENABLED", "true");
    vi.stubEnv("NODE_ENV", "test");
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "gemprint-upload-flow-"));
    vi.spyOn(process, "cwd").mockReturnValue(tempDir);
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it("init → PUT → finalize records a real PDF", async () => {
    const init = await initPost(
      new Request("http://localhost/api/storefront/uploads/init", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          fileName: "art.pdf",
          contentType: "application/pdf",
          size: PDF_BYTES.length,
        }),
      })
    );
    expect(init.status).toBe(200);
    const initBody = (await init.json()) as {
      url: string;
      key: string;
      token: string;
      provider: string;
    };
    expect(initBody.provider).toBe("local");
    expect(initBody.url).toBe(`/api/storefront/uploads/local/${initBody.key}`);

    const put = await localPut(
      new Request(`http://localhost${initBody.url}`, {
        method: "PUT",
        headers: { "content-type": "application/pdf" },
        body: PDF_BYTES,
      }),
      { params: Promise.resolve({ key: initBody.key.split("/") }) }
    );
    expect(put.status).toBe(200);

    const stored = await fs.readFile(path.join(tempDir, "media", initBody.key));
    expect(new Uint8Array(stored)).toEqual(PDF_BYTES);

    const finalize = await finalizePost(
      new Request("http://localhost/api/storefront/uploads/finalize", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          key: initBody.key,
          token: initBody.token,
          fileName: "art.pdf",
          size: PDF_BYTES.length,
        }),
      })
    );
    expect(finalize.status).toBe(200);
    const finalizeBody = (await finalize.json()) as {
      id: number;
      displayName: string;
      uploadToken: string;
    };
    expect(finalizeBody.id).toBe(123);
    expect(finalizeBody.displayName).toBe("art.pdf");
    expect(finalizeBody.uploadToken).toMatch(/^[0-9a-f]{64}$/);

    // The record stores only the hash of the token, never the token itself,
    // and the hash verifies against the token returned to the uploader.
    const recordArg = vi.mocked(createPrintFileRecord).mock.calls[0][0] as {
      key: string;
      displayName: string;
      size: number;
      provider: string;
      claimToken: string;
    };
    expect(recordArg).toMatchObject({
      key: initBody.key,
      displayName: "art.pdf",
      size: PDF_BYTES.length,
      provider: "local",
    });
    expect(recordArg.claimToken).toMatch(/^[0-9a-f]{64}$/);
    expect(recordArg.claimToken).not.toBe(finalizeBody.uploadToken);
    expect(recordArg.claimToken).toBe(hashClaimToken(finalizeBody.uploadToken));
    expect(
      verifyClaimToken(finalizeBody.uploadToken, recordArg.claimToken)
    ).toBe(true);
    expect(verifyClaimToken("wrong-token", recordArg.claimToken)).toBe(false);
  });

  it("finalize rejects a declared size that does not match the stored file", async () => {
    const init = await initPost(
      new Request("http://localhost/api/storefront/uploads/init", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          fileName: "art.pdf",
          contentType: "application/pdf",
          size: PDF_BYTES.length,
        }),
      })
    );
    const initBody = (await init.json()) as {
      url: string;
      key: string;
      token: string;
    };
    await localPut(
      new Request(`http://localhost${initBody.url}`, {
        method: "PUT",
        headers: { "content-type": "application/pdf" },
        body: PDF_BYTES,
      }),
      { params: Promise.resolve({ key: initBody.key.split("/") }) }
    );

    const finalize = await finalizePost(
      new Request("http://localhost/api/storefront/uploads/finalize", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          key: initBody.key,
          token: initBody.token,
          fileName: "art.pdf",
          size: PDF_BYTES.length + 1,
        }),
      })
    );
    expect(finalize.status).toBe(400);
    expect(await finalize.json()).toMatchObject({
      error: "uploaded file size does not match",
    });
  });

  it("finalize rejects a file that is not a PDF", async () => {
    const notPdf = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a]);
    const init = await initPost(
      new Request("http://localhost/api/storefront/uploads/init", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          fileName: "art.pdf",
          contentType: "application/pdf",
          size: notPdf.length,
        }),
      })
    );
    const initBody = (await init.json()) as {
      url: string;
      key: string;
      token: string;
    };
    await localPut(
      new Request(`http://localhost${initBody.url}`, {
        method: "PUT",
        headers: { "content-type": "application/pdf" },
        body: notPdf,
      }),
      { params: Promise.resolve({ key: initBody.key.split("/") }) }
    );

    const finalize = await finalizePost(
      new Request("http://localhost/api/storefront/uploads/finalize", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          key: initBody.key,
          token: initBody.token,
          fileName: "art.pdf",
          size: notPdf.length,
        }),
      })
    );
    expect(finalize.status).toBe(400);
    expect(await finalize.json()).toMatchObject({
      error: "uploaded file is not a valid PDF",
    });
  });

  it("local PUT rejects a path-traversal key", async () => {
    const put = await localPut(
      new Request("http://localhost/api/storefront/uploads/local", {
        method: "PUT",
        headers: { "content-type": "application/pdf" },
        body: PDF_BYTES,
      }),
      {
        params: Promise.resolve({
          key: ["..", "..", "etc", "passwd"],
        }),
      }
    );
    expect(put.status).toBe(400);
    expect(await put.json()).toMatchObject({ error: "invalid storage key" });
  });
});
