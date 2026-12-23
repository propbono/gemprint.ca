import { MAX_UPLOAD_BYTES, isValidStorageKey } from "@/lib/uploads";
import {
  createUploadSessionToken,
  resolveUploadSessionSecret,
} from "@/lib/upload-session";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { orderArtworkEndpoints } from "./order-artwork-endpoints";

const mocks = vi.hoisted(() => ({
  resolveUploadDriver: vi.fn(),
  reservePendingUpload: vi.fn(),
  promotePendingUpload: vi.fn(),
  releasePendingUpload: vi.fn(),
  demotePendingUpload: vi.fn(),
  getPendingUploadStatus: vi.fn(),
}));

vi.mock("@/lib/upload-storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/upload-storage")>();
  return { ...actual, resolveUploadDriver: mocks.resolveUploadDriver };
});

vi.mock("@/lib/upload-pending", () => ({
  reservePendingUpload: mocks.reservePendingUpload,
  promotePendingUpload: mocks.promotePendingUpload,
  releasePendingUpload: mocks.releasePendingUpload,
  demotePendingUpload: mocks.demotePendingUpload,
  getPendingUploadStatus: mocks.getPendingUploadStatus,
}));

const PDF_BYTES = new Uint8Array([
  0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25,
]);
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);
const VALID_KEY = "print-files/2026/12/abc.pdf";

type HandlerReq = Parameters<
  (typeof orderArtworkEndpoints)[number]["handler"]
>[0];

function endpoint(path: string) {
  const found = orderArtworkEndpoints.find(
    (candidate) => candidate.path === path
  );
  if (!found) throw new Error(`missing ${path} endpoint`);
  return found;
}

function makeStubDriver(kind: "local" | "s3" = "local") {
  return {
    kind,
    init: vi.fn(async () => ({ url: "https://storage.example/put" })),
    verify: vi.fn(
      async (): Promise<{ size: number; head: Uint8Array } | null> => ({
        size: PDF_BYTES.length,
        head: PDF_BYTES,
      })
    ),
    delete: vi.fn(async () => undefined),
  };
}

function makeReq(
  input: {
    user?: { collection: string; id?: number; role?: string } | null;
    body?: unknown;
    create?: ReturnType<typeof vi.fn>;
  } = {}
) {
  const create =
    input.create ??
    vi.fn(async (_args: unknown) => ({
      id: 321,
      displayName: "art.pdf",
    }));
  const payload = { create };
  return {
    req: {
      user:
        input.user === undefined
          ? { collection: "users", id: 9, role: "operator" }
          : input.user,
      payload,
      json: vi.fn(async () => input.body ?? {}),
    } as unknown as HandlerReq,
    create,
  };
}

const INIT_BODY = {
  fileName: "art.pdf",
  contentType: "application/pdf",
  size: PDF_BYTES.length,
};

function validToken(key: string, expiresAt: number = Date.now() + 60_000) {
  return createUploadSessionToken(key, expiresAt, resolveUploadSessionSecret());
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.resolveUploadDriver.mockReturnValue(makeStubDriver());
  mocks.reservePendingUpload.mockResolvedValue({ allowed: true });
  mocks.promotePendingUpload.mockResolvedValue(undefined);
  mocks.releasePendingUpload.mockResolvedValue(undefined);
  mocks.demotePendingUpload.mockResolvedValue(undefined);
  mocks.getPendingUploadStatus.mockResolvedValue("pending");
});

describe("POST /api/orders/artwork-upload/init", () => {
  const init = endpoint("/artwork-upload/init");

  it("is registered as a POST endpoint", () => {
    expect(init.method).toBe("post");
  });

  it("rejects anonymous and customer callers with 401", async () => {
    const anonymous = makeReq({ user: null });
    expect((await init.handler(anonymous.req)).status).toBe(401);
    expect(mocks.reservePendingUpload).not.toHaveBeenCalled();

    const customer = makeReq({ user: { collection: "customers", id: 4 } });
    expect((await init.handler(customer.req)).status).toBe(401);
    expect(mocks.reservePendingUpload).not.toHaveBeenCalled();
  });

  it("rejects a non-PDF type and an out-of-range size with 400", async () => {
    const wrongType = makeReq({
      body: { ...INIT_BODY, contentType: "image/png" },
    });
    expect((await init.handler(wrongType.req)).status).toBe(400);

    const empty = makeReq({ body: { ...INIT_BODY, size: 0 } });
    expect((await init.handler(empty.req)).status).toBe(400);

    const oversize = makeReq({
      body: { ...INIT_BODY, size: MAX_UPLOAD_BYTES + 1 },
    });
    expect((await init.handler(oversize.req)).status).toBe(400);
    expect(mocks.reservePendingUpload).not.toHaveBeenCalled();
  });

  it("mints a key, reserves a pending slot and returns a signed URL + token", async () => {
    const driver = makeStubDriver("s3");
    mocks.resolveUploadDriver.mockReturnValue(driver);
    const { req } = makeReq({ body: INIT_BODY });

    const response = await init.handler(req);
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      ok: boolean;
      url: string;
      key: string;
      token: string;
    };
    expect(body.ok).toBe(true);
    expect(body.url).toBe("https://storage.example/put");
    expect(isValidStorageKey(body.key)).toBe(true);
    expect(typeof body.token).toBe("string");
    expect(body.token.length).toBeGreaterThan(0);

    expect(mocks.reservePendingUpload).toHaveBeenCalledTimes(1);
    const [clientKey, key, expiresAt] =
      mocks.reservePendingUpload.mock.calls[0];
    expect(clientKey).toBe("operator:9");
    expect(key).toBe(body.key);
    expect(typeof expiresAt).toBe("number");

    expect(driver.init).toHaveBeenCalledTimes(1);
    expect(driver.init).toHaveBeenCalledWith(body.key, {
      contentType: "application/pdf",
      size: PDF_BYTES.length,
    });
  });

  it("returns 503 when storage is unavailable or init fails, releasing the slot", async () => {
    mocks.resolveUploadDriver.mockReturnValue(null);
    const noDriver = makeReq({ body: INIT_BODY });
    expect((await init.handler(noDriver.req)).status).toBe(503);

    const failing = makeStubDriver("local");
    failing.init.mockRejectedValueOnce(new Error("signing down"));
    mocks.resolveUploadDriver.mockReturnValue(failing);
    const { req } = makeReq({ body: INIT_BODY });
    expect((await init.handler(req)).status).toBe(503);
    expect(mocks.releasePendingUpload).toHaveBeenCalledTimes(1);
  });
});

describe("POST /api/orders/artwork-upload/finalize", () => {
  const finalize = endpoint("/artwork-upload/finalize");

  it("is registered as a POST endpoint", () => {
    expect(finalize.method).toBe("post");
  });

  it("rejects anonymous and customer callers with 401", async () => {
    const anonymous = makeReq({ user: null });
    expect((await finalize.handler(anonymous.req)).status).toBe(401);
    expect(anonymous.create).not.toHaveBeenCalled();

    const customer = makeReq({ user: { collection: "customers", id: 4 } });
    expect((await finalize.handler(customer.req)).status).toBe(401);
    expect(customer.create).not.toHaveBeenCalled();
  });

  it("rejects malformed bodies and a bad token with 400/401", async () => {
    const badBody = makeReq({ body: { key: VALID_KEY } });
    expect((await finalize.handler(badBody.req)).status).toBe(400);

    const badToken = makeReq({
      body: {
        key: VALID_KEY,
        fileName: "art.pdf",
        size: PDF_BYTES.length,
        token: "not-a-valid-token",
      },
    });
    expect((await finalize.handler(badToken.req)).status).toBe(401);
    expect(badToken.create).not.toHaveBeenCalled();
  });

  it("rejects an expired session, cleaning up the object and releasing the slot", async () => {
    const driver = makeStubDriver("local");
    mocks.resolveUploadDriver.mockReturnValue(driver);
    const expired = validToken(VALID_KEY, Date.now() - 1000);
    const { req } = makeReq({
      body: {
        key: VALID_KEY,
        fileName: "art.pdf",
        size: PDF_BYTES.length,
        token: expired,
      },
    });

    const response = await finalize.handler(req);
    expect(response.status).toBe(410);
    expect(driver.delete).toHaveBeenCalledWith(VALID_KEY);
    expect(mocks.releasePendingUpload).toHaveBeenCalledWith(VALID_KEY);
    expect(req.payload.create).not.toHaveBeenCalled();
  });

  it("rejects a missing, oversize, size-mismatched or non-PDF object", async () => {
    const notFound = makeStubDriver("local");
    notFound.verify.mockResolvedValueOnce(null);
    mocks.resolveUploadDriver.mockReturnValue(notFound);
    const missing = makeReq({
      body: {
        key: VALID_KEY,
        fileName: "art.pdf",
        size: PDF_BYTES.length,
        token: validToken(VALID_KEY),
      },
    });
    expect((await finalize.handler(missing.req)).status).toBe(404);
    expect(missing.create).not.toHaveBeenCalled();

    const oversize = makeStubDriver("local");
    oversize.verify.mockResolvedValueOnce({
      size: MAX_UPLOAD_BYTES + 1,
      head: PDF_BYTES,
    });
    mocks.resolveUploadDriver.mockReturnValue(oversize);
    const tooBig = makeReq({
      body: {
        key: VALID_KEY,
        fileName: "art.pdf",
        size: MAX_UPLOAD_BYTES,
        token: validToken(VALID_KEY),
      },
    });
    expect((await finalize.handler(tooBig.req)).status).toBe(413);
    expect(oversize.delete).toHaveBeenCalledWith(VALID_KEY);
    expect(tooBig.create).not.toHaveBeenCalled();

    const mismatch = makeStubDriver("local");
    mismatch.verify.mockResolvedValueOnce({
      size: PDF_BYTES.length + 1,
      head: PDF_BYTES,
    });
    mocks.resolveUploadDriver.mockReturnValue(mismatch);
    const mismatched = makeReq({
      body: {
        key: VALID_KEY,
        fileName: "art.pdf",
        size: PDF_BYTES.length,
        token: validToken(VALID_KEY),
      },
    });
    const mismatchResponse = await finalize.handler(mismatched.req);
    expect(mismatchResponse.status).toBe(400);
    expect(mismatch.delete).toHaveBeenCalledWith(VALID_KEY);
    expect(mismatched.create).not.toHaveBeenCalled();

    const notPdf = makeStubDriver("local");
    notPdf.verify.mockResolvedValueOnce({
      size: PNG_BYTES.length,
      head: PNG_BYTES,
    });
    mocks.resolveUploadDriver.mockReturnValue(notPdf);
    const invalidPdf = makeReq({
      body: {
        key: VALID_KEY,
        fileName: "fake.pdf",
        size: PNG_BYTES.length,
        token: validToken(VALID_KEY),
      },
    });
    expect((await finalize.handler(invalidPdf.req)).status).toBe(400);
    expect(invalidPdf.create).not.toHaveBeenCalled();
  });

  it("verifies the object, records the print file and returns its id/displayName", async () => {
    const driver = makeStubDriver("local");
    mocks.resolveUploadDriver.mockReturnValue(driver);
    const { req, create } = makeReq({
      body: {
        key: VALID_KEY,
        fileName: "../../uploads\\My Artwork.pdf",
        size: PDF_BYTES.length,
        token: validToken(VALID_KEY),
      },
    });

    const response = await finalize.handler(req);
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      ok: boolean;
      id: number;
      displayName: string;
    };
    expect(body).toEqual({
      ok: true,
      id: 321,
      displayName: "My Artwork.pdf",
    });

    expect(driver.verify).toHaveBeenCalledWith(VALID_KEY);
    expect(mocks.promotePendingUpload).toHaveBeenCalledWith(VALID_KEY);
    expect(mocks.releasePendingUpload).toHaveBeenCalledWith(VALID_KEY);

    expect(create).toHaveBeenCalledTimes(1);
    const createArgs = create.mock.calls[0][0] as {
      collection: string;
      data: Record<string, unknown>;
      overrideAccess: boolean;
    };
    expect(createArgs.collection).toBe("print-files");
    expect(createArgs.overrideAccess).toBe(true);
    expect(createArgs.data).toEqual({
      filename: VALID_KEY,
      displayName: "My Artwork.pdf",
      mimeType: "application/pdf",
      filesize: PDF_BYTES.length,
      storageProvider: "local",
      uploadedBy: 9,
    });
    expect(JSON.stringify(body)).not.toContain(VALID_KEY);
  });

  it("records the s3 provider and demotes on record write failure", async () => {
    const driver = makeStubDriver("s3");
    mocks.resolveUploadDriver.mockReturnValue(driver);
    const okReq = makeReq({
      body: {
        key: VALID_KEY,
        fileName: "art.pdf",
        size: PDF_BYTES.length,
        token: validToken(VALID_KEY),
      },
    });
    expect((await finalize.handler(okReq.req)).status).toBe(200);
    const createArgs = okReq.create.mock.calls[0][0] as {
      data: { storageProvider: string };
    };
    expect(createArgs.data.storageProvider).toBe("s3");

    const failingCreate = makeReq({
      body: {
        key: VALID_KEY,
        fileName: "art.pdf",
        size: PDF_BYTES.length,
        token: validToken(VALID_KEY),
      },
      create: vi.fn(async (_args: unknown) => {
        throw new Error("db down");
      }),
    });
    const failingResponse = await finalize.handler(failingCreate.req);
    expect(failingResponse.status).toBe(503);
    expect(mocks.demotePendingUpload).toHaveBeenCalledWith(VALID_KEY);
  });
});
