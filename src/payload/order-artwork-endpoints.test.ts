import { MAX_UPLOAD_BYTES, isValidStorageKey } from "@/lib/uploads";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { orderArtworkEndpoints } from "./order-artwork-endpoints";

const mocks = vi.hoisted(() => ({
  resolveUploadDriver: vi.fn(),
}));

vi.mock("@/lib/upload-storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/upload-storage")>();
  return { ...actual, resolveUploadDriver: mocks.resolveUploadDriver };
});

const PDF_BYTES = new Uint8Array([
  0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25,
]);
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);

type HandlerReq = Parameters<
  (typeof orderArtworkEndpoints)[number]["handler"]
>[0];

function endpoint() {
  const found = orderArtworkEndpoints.find(
    (candidate) => candidate.path === "/artwork-upload"
  );
  if (!found) throw new Error("missing /artwork-upload endpoint");
  return found;
}

function makeStubDriver(kind: "local" | "s3" = "local") {
  return {
    kind,
    init: vi.fn(async () => ({ url: "https://storage.example/put" })),
    verify: vi.fn(async () => null),
    put: vi.fn(
      async (
        _key: string,
        _bytes: Uint8Array,
        _meta: { contentType: string }
      ) => undefined
    ),
    delete: vi.fn(async () => undefined),
    listKeys: vi.fn(async () => []),
    createDownloadUrl: vi.fn(async () => "https://storage.example/get"),
  };
}

type FakeUploadFile = {
  name?: string;
  type?: string;
  size?: number;
  arrayBuffer?: () => Promise<ArrayBuffer>;
};

function formWithFile(file: FakeUploadFile | null) {
  return {
    get: (name: string) => (name === "file" ? file : null),
  } as unknown as FormData;
}

function pdfFile(name = "art.pdf"): FakeUploadFile {
  return {
    name,
    type: "application/pdf",
    size: PDF_BYTES.length,
    arrayBuffer: async () => PDF_BYTES.slice().buffer,
  };
}

function makeReq(
  input: {
    user?: { collection: string; id?: number; role?: string } | null;
    form?: FormData;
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
      formData: vi.fn(async () => input.form ?? formWithFile(null)),
    } as unknown as HandlerReq,
    create,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.resolveUploadDriver.mockReturnValue(makeStubDriver());
});

describe("POST /api/orders/artwork-upload", () => {
  const upload = endpoint();

  it("is registered as a POST endpoint", () => {
    expect(upload.method).toBe("post");
  });

  it("rejects anonymous and customer callers with 401", async () => {
    const anonymous = makeReq({ user: null });
    const anonymousResponse = await upload.handler(anonymous.req);
    expect(anonymousResponse.status).toBe(401);
    expect(anonymous.create).not.toHaveBeenCalled();

    const customer = makeReq({ user: { collection: "customers", id: 4 } });
    const customerResponse = await upload.handler(customer.req);
    expect(customerResponse.status).toBe(401);
    expect(customer.create).not.toHaveBeenCalled();
  });

  it("rejects a missing file, non-PDF type and bad magic bytes with 400", async () => {
    const missing = makeReq({ form: formWithFile(null) });
    expect((await upload.handler(missing.req)).status).toBe(400);

    const wrongType = makeReq({
      form: formWithFile({
        name: "logo.png",
        type: "image/png",
        size: PNG_BYTES.length,
        arrayBuffer: async () => PNG_BYTES.slice().buffer,
      }),
    });
    expect((await upload.handler(wrongType.req)).status).toBe(400);
    expect(wrongType.create).not.toHaveBeenCalled();

    const notPdf = makeReq({
      form: formWithFile({
        name: "fake.pdf",
        type: "application/pdf",
        size: PNG_BYTES.length,
        arrayBuffer: async () => PNG_BYTES.slice().buffer,
      }),
    });
    expect((await upload.handler(notPdf.req)).status).toBe(400);
    expect(notPdf.create).not.toHaveBeenCalled();
  });

  it("rejects an empty or oversize file with 400", async () => {
    const empty = makeReq({
      form: formWithFile({
        name: "empty.pdf",
        type: "application/pdf",
        size: 0,
        arrayBuffer: async () => new ArrayBuffer(0),
      }),
    });
    expect((await upload.handler(empty.req)).status).toBe(400);

    const oversize = makeReq({
      form: formWithFile({
        name: "huge.pdf",
        type: "application/pdf",
        size: MAX_UPLOAD_BYTES + 1,
        arrayBuffer: async () => new ArrayBuffer(0),
      }),
    });
    const response = await upload.handler(oversize.req);
    expect(response.status).toBe(400);
    expect(oversize.create).not.toHaveBeenCalled();
  });

  it("stores the PDF under a generated key and creates the print-file record", async () => {
    const driver = makeStubDriver("local");
    mocks.resolveUploadDriver.mockReturnValue(driver);
    const form = formWithFile(pdfFile("../../uploads\\My Artwork"));
    const { req, create } = makeReq({ form });

    const response = await upload.handler(req);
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

    expect(driver.put).toHaveBeenCalledTimes(1);
    const [key, bytes, meta] = driver.put.mock.calls[0];
    expect(isValidStorageKey(key)).toBe(true);
    expect(key).not.toContain("My Artwork");
    expect(Array.from(bytes)).toEqual(Array.from(PDF_BYTES));
    expect(meta.contentType).toBe("application/pdf");

    expect(create).toHaveBeenCalledTimes(1);
    const createArgs = create.mock.calls[0][0] as {
      collection: string;
      data: Record<string, unknown>;
      overrideAccess: boolean;
    };
    expect(createArgs.collection).toBe("print-files");
    expect(createArgs.overrideAccess).toBe(true);
    expect(createArgs.data).toEqual({
      filename: key,
      displayName: "My Artwork.pdf",
      mimeType: "application/pdf",
      filesize: PDF_BYTES.length,
      storageProvider: "local",
      uploadedBy: 9,
    });
    // The private object key is never returned to the client.
    expect(JSON.stringify(body)).not.toContain(key);
  });

  it("generates a unique key for every upload and records the s3 provider", async () => {
    const driver = makeStubDriver("s3");
    mocks.resolveUploadDriver.mockReturnValue(driver);
    const first = makeReq({ form: formWithFile(pdfFile()) });
    const second = makeReq({ form: formWithFile(pdfFile()) });

    expect((await upload.handler(first.req)).status).toBe(200);
    expect((await upload.handler(second.req)).status).toBe(200);
    const keys = driver.put.mock.calls.map((call) => call[0]);
    expect(keys).toHaveLength(2);
    expect(keys[0]).not.toBe(keys[1]);
    const secondArgs = second.create.mock.calls[0][0] as {
      data: { storageProvider: string };
    };
    expect(secondArgs.data.storageProvider).toBe("s3");
  });

  it("returns 503 and cleans up when storage or the record write fails", async () => {
    const failingPut = makeStubDriver("local");
    failingPut.put.mockRejectedValueOnce(new Error("storage down"));
    mocks.resolveUploadDriver.mockReturnValue(failingPut);
    const putFail = makeReq({ form: formWithFile(pdfFile()) });
    expect((await upload.handler(putFail.req)).status).toBe(503);
    expect(putFail.create).not.toHaveBeenCalled();

    const driver = makeStubDriver("local");
    mocks.resolveUploadDriver.mockReturnValue(driver);
    const failingCreate = makeReq({
      form: formWithFile(pdfFile()),
      create: vi.fn(async (_args: unknown) => {
        throw new Error("db down");
      }),
    });
    expect((await upload.handler(failingCreate.req)).status).toBe(503);
    expect(driver.delete).toHaveBeenCalledTimes(1);
    expect(driver.delete).toHaveBeenCalledWith(driver.put.mock.calls[0][0]);
  });
});
