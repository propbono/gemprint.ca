import {
  createUploadSessionToken,
  resolveUploadSessionSecret,
} from "@/lib/upload-session";
import type { UploadDriver } from "@/lib/upload-storage";
import { MAX_UPLOAD_BYTES } from "@/lib/uploads";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as finalizePost } from "./finalize/route";
import { POST as initPost } from "./init/route";

type PendingRow = {
  clientKey: string;
  expiresAt: number;
  status: "pending" | "ready";
};

const pendingState = vi.hoisted(() => {
  const rows = new Map<string, PendingRow>();
  return {
    rows,
    reset() {
      rows.clear();
    },
  };
});

vi.mock("@/lib/upload-pending", () => ({
  MAX_SWEEP_DELETIONS: 1000,
  reservePendingUpload: vi.fn(
    async (
      clientKey: string,
      storageKey: string,
      expiresAt: number,
      now: number = Date.now()
    ) => {
      const rawMax = Number(process.env.STOREFRONT_UPLOAD_PENDING_MAX);
      const max = Number.isInteger(rawMax) && rawMax > 0 ? rawMax : 10;
      const active = [...pendingState.rows.values()].filter(
        (row) =>
          row.clientKey === clientKey &&
          row.status === "pending" &&
          row.expiresAt > now
      );
      if (active.length >= max) {
        const soonest = Math.min(...active.map((row) => row.expiresAt));
        return {
          allowed: false,
          retryAfterSeconds: Math.max(1, Math.ceil((soonest - now) / 1000)),
        };
      }
      pendingState.rows.set(storageKey, {
        clientKey,
        expiresAt,
        status: "pending",
      });
      return { allowed: true };
    }
  ),
  promotePendingUpload: vi.fn(async (storageKey: string) => {
    const row = pendingState.rows.get(storageKey);
    if (row) row.status = "ready";
  }),
  releasePendingUpload: vi.fn(async (storageKey: string) => {
    pendingState.rows.delete(storageKey);
  }),
  getPendingUploadStatus: vi.fn(async (storageKey: string) => {
    const row = pendingState.rows.get(storageKey);
    if (!row) return "absent";
    return row.status;
  }),
  demotePendingUpload: vi.fn(async (storageKey: string) => {
    const row = pendingState.rows.get(storageKey);
    if (row) row.status = "pending";
  }),
  findExpiredPendingUploadKeys: vi.fn(async () => []),
  deletePendingUploadRows: vi.fn(async () => undefined),
}));

vi.mock("@/lib/payload-data", () => ({
  createPrintFileRecord: vi.fn(async () => ({
    id: 123,
    displayName: "art.pdf",
  })),
}));

vi.mock("@/lib/upload-storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/upload-storage")>();
  return { ...actual, resolveUploadDriver: vi.fn() };
});

import { createPrintFileRecord } from "@/lib/payload-data";
import { releasePendingUpload } from "@/lib/upload-pending";
import { resetUploadLimits } from "@/lib/upload-limits";
import { resolveUploadDriver } from "@/lib/upload-storage";

const PDF_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e]);
const NOT_PDF = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);

type StubDriver = UploadDriver & {
  init: ReturnType<typeof vi.fn>;
  verify: ReturnType<typeof vi.fn>;
  put: ReturnType<typeof vi.fn>;
  delete: ReturnType<typeof vi.fn>;
  createDownloadUrl: ReturnType<typeof vi.fn>;
};

function makeStubDriver(
  verifyResult: { size: number; head: Uint8Array } | null
): StubDriver {
  return {
    kind: "s3",
    init: vi.fn(async () => ({ url: "https://storage.example/put" })),
    verify: vi.fn(async () => verifyResult),
    put: vi.fn(async () => undefined),
    delete: vi.fn(async () => undefined),
    listKeys: vi.fn(async () => []),
    createDownloadUrl: vi.fn(async () => "https://storage.example/get"),
  };
}

function postJson(path: string, body: unknown, ip = "203.0.113.10") {
  return new Request(`http://localhost${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": ip,
    },
    body: JSON.stringify(body),
  });
}

const INIT_BODY = {
  fileName: "art.pdf",
  contentType: "application/pdf",
  size: PDF_BYTES.length,
};

const KEY = "print-files/2026/12/abc-123.pdf";

function sessionToken(
  key: string = KEY,
  expiresAt: number = Date.now() + 15 * 60 * 1000
): string {
  return createUploadSessionToken(key, expiresAt, resolveUploadSessionSecret());
}

function seedPendingRow(
  key: string = KEY,
  status: "pending" | "ready" = "pending"
): void {
  pendingState.rows.set(key, {
    clientKey: "203.0.113.10",
    expiresAt: Date.now() + 15 * 60 * 1000,
    status,
  });
}

beforeEach(() => {
  vi.stubEnv("STOREFRONT_ENABLED", "true");
  vi.mocked(createPrintFileRecord).mockClear();
  pendingState.reset();
  resetUploadLimits();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.mocked(resolveUploadDriver).mockReset();
  process.env.STOREFRONT_UPLOAD_INIT_RATE_LIMIT_MAX = undefined;
  process.env.STOREFRONT_UPLOAD_INIT_RATE_LIMIT_WINDOW_MS = undefined;
  process.env.STOREFRONT_UPLOAD_FINALIZE_RATE_LIMIT_MAX = undefined;
  process.env.STOREFRONT_UPLOAD_FINALIZE_RATE_LIMIT_WINDOW_MS = undefined;
  process.env.STOREFRONT_UPLOAD_PENDING_MAX = undefined;
  process.env.STOREFRONT_UPLOAD_PENDING_TTL_MS = undefined;
  pendingState.reset();
  resetUploadLimits();
});

describe("init rate limit and pending quota", () => {
  it("returns 429 + Retry-After once the per-IP init limit is exceeded", async () => {
    const driver = makeStubDriver({ size: PDF_BYTES.length, head: PDF_BYTES });
    vi.mocked(resolveUploadDriver).mockReturnValue(driver);
    process.env.STOREFRONT_UPLOAD_INIT_RATE_LIMIT_MAX = "2";

    const first = await initPost(
      postJson("/api/storefront/uploads/init", INIT_BODY)
    );
    const second = await initPost(
      postJson("/api/storefront/uploads/init", INIT_BODY)
    );
    const third = await initPost(
      postJson("/api/storefront/uploads/init", INIT_BODY)
    );

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(third.status).toBe(429);
    const retryAfter = Number(third.headers.get("retry-after"));
    expect(retryAfter).toBeGreaterThan(0);
    expect(await third.json()).toMatchObject({ error: "too many requests" });
    expect(driver.init).toHaveBeenCalledTimes(2);
  });

  it("rejects with 429 when the client is at the pending-upload quota", async () => {
    const driver = makeStubDriver({ size: PDF_BYTES.length, head: PDF_BYTES });
    vi.mocked(resolveUploadDriver).mockReturnValue(driver);
    process.env.STOREFRONT_UPLOAD_PENDING_MAX = "1";

    const first = await initPost(
      postJson("/api/storefront/uploads/init", INIT_BODY)
    );
    const second = await initPost(
      postJson("/api/storefront/uploads/init", INIT_BODY)
    );

    expect(first.status).toBe(200);
    expect(second.status).toBe(429);
    expect(Number(second.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(await second.json()).toMatchObject({
      error: expect.stringContaining("pending uploads"),
    });
    // The over-quota request must not mint a presigned URL.
    expect(driver.init).toHaveBeenCalledTimes(1);
  });

  it("keeps the success response shape", async () => {
    vi.mocked(resolveUploadDriver).mockReturnValue(
      makeStubDriver({ size: PDF_BYTES.length, head: PDF_BYTES })
    );
    const response = await initPost(
      postJson("/api/storefront/uploads/init", INIT_BODY)
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual([
      "key",
      "provider",
      "token",
      "url",
    ]);
    expect(body.url).toBe("https://storage.example/put");
    expect(body.provider).toBe("s3");
    expect(typeof body.token).toBe("string");
  });
});

describe("finalize rate limit", () => {
  it("returns 429 + Retry-After once the per-IP finalize limit is exceeded", async () => {
    const driver = makeStubDriver({ size: PDF_BYTES.length, head: PDF_BYTES });
    vi.mocked(resolveUploadDriver).mockReturnValue(driver);
    process.env.STOREFRONT_UPLOAD_FINALIZE_RATE_LIMIT_MAX = "1";

    const body = {
      key: KEY,
      token: sessionToken(),
      fileName: "art.pdf",
      size: PDF_BYTES.length,
    };
    const first = await finalizePost(
      postJson("/api/storefront/uploads/finalize", body)
    );
    const second = await finalizePost(
      postJson("/api/storefront/uploads/finalize", body)
    );

    expect(first.status).toBe(200);
    expect(second.status).toBe(429);
    expect(Number(second.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(await second.json()).toMatchObject({ error: "too many requests" });
    expect(driver.verify).toHaveBeenCalledTimes(1);
  });
});

describe("finalize verification against the stored object", () => {
  const finalizeBody = {
    key: KEY,
    token: sessionToken(),
    fileName: "art.pdf",
    size: PDF_BYTES.length,
  };

  it("rejects an object over the 64 MB cap with 413, deletes it, and records nothing", async () => {
    const driver = makeStubDriver({
      size: MAX_UPLOAD_BYTES + 1,
      head: PDF_BYTES,
    });
    vi.mocked(resolveUploadDriver).mockReturnValue(driver);
    seedPendingRow();

    const response = await finalizePost(
      postJson("/api/storefront/uploads/finalize", finalizeBody)
    );

    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({
      error: expect.stringContaining("64 MB"),
    });
    expect(driver.delete).toHaveBeenCalledWith(KEY);
    expect(createPrintFileRecord).not.toHaveBeenCalled();
  });

  it("does not trust the client size: a declared-small object that is over the cap is rejected", async () => {
    // Client declares 7 bytes (passes shape validation) but the stored object
    // is 64 MB + 1.
    const driver = makeStubDriver({
      size: MAX_UPLOAD_BYTES + 100,
      head: PDF_BYTES,
    });
    vi.mocked(resolveUploadDriver).mockReturnValue(driver);
    seedPendingRow();

    const response = await finalizePost(
      postJson("/api/storefront/uploads/finalize", finalizeBody)
    );

    expect(response.status).toBe(413);
    expect(driver.delete).toHaveBeenCalledWith(KEY);
    expect(createPrintFileRecord).not.toHaveBeenCalled();
  });

  it("rejects a stored size mismatch with 400, deletes it, and records nothing", async () => {
    const driver = makeStubDriver({
      size: PDF_BYTES.length + 1,
      head: PDF_BYTES,
    });
    vi.mocked(resolveUploadDriver).mockReturnValue(driver);
    seedPendingRow();

    const response = await finalizePost(
      postJson("/api/storefront/uploads/finalize", finalizeBody)
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: "uploaded file size does not match",
    });
    expect(driver.delete).toHaveBeenCalledWith(KEY);
    expect(createPrintFileRecord).not.toHaveBeenCalled();
  });

  it("rejects a non-PDF object with 400, deletes it, and records nothing", async () => {
    const driver = makeStubDriver({
      size: NOT_PDF.length,
      head: NOT_PDF,
    });
    vi.mocked(resolveUploadDriver).mockReturnValue(driver);
    seedPendingRow();

    const response = await finalizePost(
      postJson("/api/storefront/uploads/finalize", {
        ...finalizeBody,
        size: NOT_PDF.length,
      })
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: "uploaded file is not a valid PDF",
    });
    expect(driver.delete).toHaveBeenCalledWith(KEY);
    expect(createPrintFileRecord).not.toHaveBeenCalled();
  });

  it("records the verified size and releases the pending slot on success", async () => {
    const driver = makeStubDriver({ size: PDF_BYTES.length, head: PDF_BYTES });
    vi.mocked(resolveUploadDriver).mockReturnValue(driver);
    process.env.STOREFRONT_UPLOAD_PENDING_MAX = "1";

    const init = await initPost(
      postJson("/api/storefront/uploads/init", INIT_BODY)
    );
    expect(init.status).toBe(200);
    const { key, token } = (await init.json()) as {
      key: string;
      token: string;
    };

    const finalize = await finalizePost(
      postJson("/api/storefront/uploads/finalize", {
        key,
        token,
        fileName: "art.pdf",
        size: PDF_BYTES.length,
      })
    );
    expect(finalize.status).toBe(200);
    expect(await finalize.json()).toMatchObject({
      id: 123,
      displayName: "art.pdf",
      uploadToken: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(driver.delete).not.toHaveBeenCalled();
    expect(createPrintFileRecord).toHaveBeenCalledWith(
      expect.objectContaining({ key, size: PDF_BYTES.length, provider: "s3" })
    );

    // The slot is free again, so another init is accepted.
    const nextInit = await initPost(
      postJson("/api/storefront/uploads/init", INIT_BODY)
    );
    expect(nextInit.status).toBe(200);
  });

  it("returns 404 when the object does not exist and records nothing", async () => {
    const driver = makeStubDriver(null);
    vi.mocked(resolveUploadDriver).mockReturnValue(driver);

    const response = await finalizePost(
      postJson("/api/storefront/uploads/finalize", finalizeBody)
    );

    expect(response.status).toBe(404);
    expect(createPrintFileRecord).not.toHaveBeenCalled();
  });

  it("fails closed with 503 and preserves the object + pending row when verification errors", async () => {
    const driver = makeStubDriver(null);
    driver.verify = vi.fn(async () => {
      throw new Error("R2 unavailable");
    });
    vi.mocked(resolveUploadDriver).mockReturnValue(driver);
    seedPendingRow();
    vi.mocked(releasePendingUpload).mockClear();

    const response = await finalizePost(
      postJson("/api/storefront/uploads/finalize", finalizeBody)
    );

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      error: "could not verify the uploaded file",
    });
    expect(driver.delete).not.toHaveBeenCalled();
    expect(releasePendingUpload).not.toHaveBeenCalled();
    expect(createPrintFileRecord).not.toHaveBeenCalled();
  });

  it("rejects an invalid upload token with 401 without verifying or recording", async () => {
    const driver = makeStubDriver({ size: PDF_BYTES.length, head: PDF_BYTES });
    vi.mocked(resolveUploadDriver).mockReturnValue(driver);

    const response = await finalizePost(
      postJson("/api/storefront/uploads/finalize", {
        ...finalizeBody,
        token: "not-a-valid-token",
      })
    );

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({
      error: "invalid upload token",
    });
    expect(driver.verify).not.toHaveBeenCalled();
    expect(driver.delete).not.toHaveBeenCalled();
    expect(createPrintFileRecord).not.toHaveBeenCalled();
  });

  it("rejects a token signed for a different storage key", async () => {
    const driver = makeStubDriver({ size: PDF_BYTES.length, head: PDF_BYTES });
    vi.mocked(resolveUploadDriver).mockReturnValue(driver);

    const response = await finalizePost(
      postJson("/api/storefront/uploads/finalize", {
        ...finalizeBody,
        token: sessionToken("print-files/2026/12/other-key.pdf"),
      })
    );

    expect(response.status).toBe(401);
    expect(driver.verify).not.toHaveBeenCalled();
    expect(createPrintFileRecord).not.toHaveBeenCalled();
  });
});

describe("abandoned upload cleanup", () => {
  it("rejects and deletes a finalize whose session token has expired", async () => {
    vi.useFakeTimers();
    try {
      const driver = makeStubDriver({
        size: PDF_BYTES.length,
        head: PDF_BYTES,
      });
      vi.mocked(resolveUploadDriver).mockReturnValue(driver);
      process.env.STOREFRONT_UPLOAD_PENDING_TTL_MS = "60000";

      const init = await initPost(
        postJson("/api/storefront/uploads/init", INIT_BODY)
      );
      expect(init.status).toBe(200);
      const { key, token } = (await init.json()) as {
        key: string;
        token: string;
      };

      vi.setSystemTime(Date.now() + 60_001);

      const finalize = await finalizePost(
        postJson("/api/storefront/uploads/finalize", {
          key,
          token,
          fileName: "art.pdf",
          size: PDF_BYTES.length,
        })
      );
      expect(finalize.status).toBe(410);
      expect(await finalize.json()).toMatchObject({
        error: "upload session expired",
      });
      expect(driver.delete).toHaveBeenCalledWith(key);
      expect(driver.verify).not.toHaveBeenCalled();
      expect(createPrintFileRecord).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not delete a finalized object when the same token is replayed after expiry", async () => {
    vi.useFakeTimers();
    try {
      const driver = makeStubDriver({
        size: PDF_BYTES.length,
        head: PDF_BYTES,
      });
      vi.mocked(resolveUploadDriver).mockReturnValue(driver);
      process.env.STOREFRONT_UPLOAD_PENDING_TTL_MS = "60000";

      const init = await initPost(
        postJson("/api/storefront/uploads/init", INIT_BODY)
      );
      expect(init.status).toBe(200);
      const { key, token } = (await init.json()) as {
        key: string;
        token: string;
      };

      const finalized = await finalizePost(
        postJson("/api/storefront/uploads/finalize", {
          key,
          token,
          fileName: "art.pdf",
          size: PDF_BYTES.length,
        })
      );
      expect(finalized.status).toBe(200);

      vi.setSystemTime(Date.now() + 60_001);

      const replay = await finalizePost(
        postJson("/api/storefront/uploads/finalize", {
          key,
          token,
          fileName: "art.pdf",
          size: PDF_BYTES.length,
        })
      );
      expect(replay.status).toBe(410);
      expect(await replay.json()).toMatchObject({
        error: "upload session expired",
      });
      expect(driver.delete).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
