import type { UploadDriver } from "@/lib/upload-storage";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as sweepGet } from "./sweep/route";

vi.mock("@/lib/payload-data", () => ({
  getExistingPrintFileKeys: vi.fn(async () => new Set<string>()),
}));

vi.mock("@/lib/upload-storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/upload-storage")>();
  return { ...actual, resolveUploadDriver: vi.fn() };
});

import { getExistingPrintFileKeys } from "@/lib/payload-data";
import { resolveUploadDriver } from "@/lib/upload-storage";

function makeDriver(keys: { key: string; lastModified: number }[]) {
  const deleted: string[] = [];
  const driver = {
    kind: "s3",
    init: vi.fn(async () => ({ url: "https://storage.example/put" })),
    verify: vi.fn(async () => null),
    delete: vi.fn(async (key: string) => {
      deleted.push(key);
    }),
    listKeys: vi.fn(async () => keys),
    createDownloadUrl: vi.fn(async () => null),
  };
  return { driver, deleted };
}

function sweepRequest(authorization = "Bearer test-secret") {
  return new Request("http://localhost/api/storefront/uploads/sweep", {
    headers: { authorization },
  });
}

beforeEach(() => {
  vi.stubEnv("STOREFRONT_ENABLED", "true");
  process.env.CRON_SECRET = "test-secret";
});

afterEach(() => {
  vi.unstubAllEnvs();
  process.env.CRON_SECRET = undefined;
  vi.mocked(resolveUploadDriver).mockReset();
  vi.mocked(getExistingPrintFileKeys).mockReset();
});

describe("storefront upload sweep", () => {
  it("deletes stale unfinalized objects and skips finalized/fresh ones", async () => {
    const now = Date.now();
    const stale = now - 20 * 60 * 1000;
    const keys = [
      { key: "print-files/2026/12/stale.pdf", lastModified: stale },
      {
        key: "print-files/2026/12/finalized.pdf",
        lastModified: stale,
      },
      { key: "print-files/2026/12/fresh.pdf", lastModified: now - 60_000 },
      { key: "print-files/2026/12/invalid..pdf", lastModified: stale },
    ];
    const { driver, deleted } = makeDriver(keys);
    vi.mocked(resolveUploadDriver).mockReturnValue(
      driver as unknown as UploadDriver
    );
    vi.mocked(getExistingPrintFileKeys).mockResolvedValue(
      new Set(["print-files/2026/12/finalized.pdf"])
    );

    const response = await sweepGet(sweepRequest());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ deleted: 1, scanned: 4 });
    expect(deleted).toEqual(["print-files/2026/12/stale.pdf"]);
  });

  it("rejects a missing or wrong cron secret", async () => {
    expect((await sweepGet(sweepRequest("Bearer wrong"))).status).toBe(401);
    expect((await sweepGet(sweepRequest(""))).status).toBe(401);
  });

  it("fails closed when the database is unreachable", async () => {
    const { driver } = makeDriver([
      {
        key: "print-files/2026/12/stale.pdf",
        lastModified: Date.now() - 20 * 60 * 1000,
      },
    ]);
    vi.mocked(resolveUploadDriver).mockReturnValue(
      driver as unknown as UploadDriver
    );
    vi.mocked(getExistingPrintFileKeys).mockResolvedValue(null);

    const response = await sweepGet(sweepRequest());

    expect(response.status).toBe(503);
    expect(driver.delete).not.toHaveBeenCalled();
  });
});
