import type { UploadDriver } from "@/lib/upload-storage";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as sweepGet } from "./sweep/route";

vi.mock("@/lib/upload-pending", () => ({
  MAX_SWEEP_DELETIONS: 1000,
  findExpiredPendingUploadKeys: vi.fn(async () => []),
  deletePendingUploadRows: vi.fn(async () => undefined),
}));

vi.mock("@/lib/upload-storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/upload-storage")>();
  return { ...actual, resolveUploadDriver: vi.fn() };
});

import {
  deletePendingUploadRows,
  findExpiredPendingUploadKeys,
} from "@/lib/upload-pending";
import { resolveUploadDriver } from "@/lib/upload-storage";

function makeDriver() {
  const deleted: string[] = [];
  const driver = {
    kind: "s3",
    init: vi.fn(async () => ({ url: "https://storage.example/put" })),
    verify: vi.fn(async () => null),
    delete: vi.fn(async (key: string) => {
      deleted.push(key);
    }),
    listKeys: vi.fn(async () => []),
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
  vi.mocked(findExpiredPendingUploadKeys).mockReset();
  vi.mocked(deletePendingUploadRows).mockReset();
});

describe("storefront upload sweep", () => {
  it("deletes the stored object for every expired pending record", async () => {
    const keys = [
      "print-files/2026/12/stale-a.pdf",
      "print-files/2026/12/stale-b.pdf",
    ];
    const { driver, deleted } = makeDriver();
    vi.mocked(resolveUploadDriver).mockReturnValue(
      driver as unknown as UploadDriver
    );
    vi.mocked(findExpiredPendingUploadKeys).mockResolvedValue(keys);

    const response = await sweepGet(sweepRequest());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ deleted: 2, scanned: 2 });
    expect(deleted).toEqual(keys);
    expect(deletePendingUploadRows).toHaveBeenCalledWith(keys);
  });

  it("keeps the pending-upload row when the object delete fails", async () => {
    const keys = [
      "print-files/2026/12/stale-a.pdf",
      "print-files/2026/12/stale-b.pdf",
    ];
    const { driver, deleted } = makeDriver();
    driver.delete = vi.fn(async (key: string) => {
      if (key === keys[0]) throw new Error("R2 unavailable");
      deleted.push(key);
    });
    vi.mocked(resolveUploadDriver).mockReturnValue(
      driver as unknown as UploadDriver
    );
    vi.mocked(findExpiredPendingUploadKeys).mockResolvedValue(keys);

    const response = await sweepGet(sweepRequest());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ deleted: 1, scanned: 2 });
    expect(deleted).toEqual([keys[1]]);
    expect(deletePendingUploadRows).toHaveBeenCalledWith([keys[1]]);
  });

  it("deletes no objects when there are no expired pending records", async () => {
    const { driver, deleted } = makeDriver();
    vi.mocked(resolveUploadDriver).mockReturnValue(
      driver as unknown as UploadDriver
    );
    vi.mocked(findExpiredPendingUploadKeys).mockResolvedValue([]);

    const response = await sweepGet(sweepRequest());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ deleted: 0, scanned: 0 });
    expect(deleted).toEqual([]);
    expect(deletePendingUploadRows).toHaveBeenCalledWith([]);
  });

  it("rejects a missing or wrong cron secret", async () => {
    expect((await sweepGet(sweepRequest("Bearer wrong"))).status).toBe(401);
    expect((await sweepGet(sweepRequest(""))).status).toBe(401);
  });

  it("fails closed when the pending-upload query is unreachable", async () => {
    const { driver } = makeDriver();
    vi.mocked(resolveUploadDriver).mockReturnValue(
      driver as unknown as UploadDriver
    );
    vi.mocked(findExpiredPendingUploadKeys).mockRejectedValue(
      new Error("db down")
    );

    const response = await sweepGet(sweepRequest());

    expect(response.status).toBe(503);
    expect(driver.delete).not.toHaveBeenCalled();
    expect(deletePendingUploadRows).not.toHaveBeenCalled();
  });
});
