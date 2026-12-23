import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  authenticateOperator: vi.fn(),
  getPrintFileById: vi.fn(),
  isStorefrontEnabled: vi.fn(),
  resolveUploadDriver: vi.fn(),
}));

vi.mock("@/lib/payload-data", () => ({
  authenticateOperator: mocks.authenticateOperator,
  getPrintFileById: mocks.getPrintFileById,
}));
vi.mock("@/lib/storefront", () => ({
  isStorefrontEnabled: mocks.isStorefrontEnabled,
}));
vi.mock("@/lib/upload-storage", () => ({
  localStorageRoot: () => "/tmp/gemprint-media",
  resolveUploadDriver: mocks.resolveUploadDriver,
}));

import { GET } from "./route";

function request() {
  return new Request("http://localhost/api/storefront/uploads/download/1", {
    headers: { authorization: "Bearer test" },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.isStorefrontEnabled.mockReturnValue(true);
});

describe("GET /api/storefront/uploads/download/[id] (operator artwork download)", () => {
  it("rejects an anonymous caller with 401", async () => {
    mocks.authenticateOperator.mockResolvedValue(false);
    mocks.getPrintFileById.mockResolvedValue({
      filename: "k",
      displayName: "a.pdf",
    });

    const response = await GET(request(), {
      params: Promise.resolve({ id: "1" }),
    });
    expect(response.status).toBe(401);
    expect(mocks.getPrintFileById).not.toHaveBeenCalled();
  });

  it("rejects a customer caller with 401 (customers are never operators)", async () => {
    // `authenticateOperator` only accepts the `users` (operator) collection, so
    // a customer's session returns false and the route 401s before any record
    // is resolved — a customer can never fetch another client's artwork.
    mocks.authenticateOperator.mockResolvedValue(false);

    const response = await GET(request(), {
      params: Promise.resolve({ id: "1" }),
    });
    expect(response.status).toBe(401);
    expect(mocks.getPrintFileById).not.toHaveBeenCalled();
  });

  it("redirects an operator to a presigned S3/R2 download URL", async () => {
    mocks.authenticateOperator.mockResolvedValue(true);
    mocks.getPrintFileById.mockResolvedValue({
      filename: "print-files/2026/12/artwork.pdf",
      displayName: "customer-artwork.pdf",
    });
    mocks.resolveUploadDriver.mockReturnValue({
      kind: "s3",
      createDownloadUrl: vi
        .fn()
        .mockResolvedValue("https://example.com/presigned-object"),
    });

    const response = await GET(request(), {
      params: Promise.resolve({ id: "1" }),
    });
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "https://example.com/presigned-object"
    );
  });

  it("returns 404 for an unknown print-file id", async () => {
    mocks.authenticateOperator.mockResolvedValue(true);
    mocks.getPrintFileById.mockResolvedValue(null);

    const response = await GET(request(), {
      params: Promise.resolve({ id: "1" }),
    });
    expect(response.status).toBe(404);
  });
});
