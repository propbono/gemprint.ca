import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  refreshProductPrices: vi.fn(),
}));

vi.mock("@/lib/prices/refresh", () => ({
  refreshProductPrices: mocks.refreshProductPrices,
}));

import { GET as refreshGet, maxDuration } from "./route";

function refreshRequest(authorization = "Bearer test-secret") {
  return new Request("http://localhost/api/prices/refresh", {
    headers: { authorization },
  });
}

beforeEach(() => {
  process.env.CRON_SECRET = "test-secret";
  mocks.refreshProductPrices.mockResolvedValue({
    skipped: false,
    completed: true,
    rowsRefreshed: 120,
    refreshErrors: 0,
    productsScanned: 7,
    scanErrors: 0,
    cursor: null,
    fromCursor: null,
    summary:
      "120 stored row(s) refreshed, 0 refresh error(s), 7 product(s) from-price scanned, 0 scan error(s)",
    lastPriceRefreshAt: "2026-01-10T07:00:00.000Z",
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  process.env.CRON_SECRET = undefined;
  mocks.refreshProductPrices.mockReset();
});

describe("price refresh cron", () => {
  it("exports maxDuration = 60 for the Vercel Hobby function limit", () => {
    expect(maxDuration).toBe(60);
  });

  it("returns the refresh summary", async () => {
    const response = await refreshGet(refreshRequest());

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      skipped: false,
      completed: true,
      rowsRefreshed: 120,
      productsScanned: 7,
    });
    expect(mocks.refreshProductPrices).toHaveBeenCalledTimes(1);
    // The cron route never forces a run — it respects the cadence.
    expect(mocks.refreshProductPrices).toHaveBeenCalledWith();
  });

  it("returns the skipped result when no refresh is due", async () => {
    mocks.refreshProductPrices.mockResolvedValue({
      skipped: true,
      reason: "not due until 2026-01-13T07:00:00.000Z (cadence 3 day(s))",
    });

    const response = await refreshGet(refreshRequest());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      skipped: true,
      reason: "not due until 2026-01-13T07:00:00.000Z (cadence 3 day(s))",
    });
  });

  it("rejects a missing or wrong cron secret with 401", async () => {
    expect((await refreshGet(refreshRequest("Bearer wrong"))).status).toBe(401);
    expect((await refreshGet(refreshRequest(""))).status).toBe(401);
    expect(mocks.refreshProductPrices).not.toHaveBeenCalled();
  });

  it("returns 401 when CRON_SECRET is not configured", async () => {
    process.env.CRON_SECRET = undefined;

    const response = await refreshGet(refreshRequest());

    expect(response.status).toBe(401);
    expect(mocks.refreshProductPrices).not.toHaveBeenCalled();
  });

  it("ignores a force query param", async () => {
    const request = new Request("http://localhost/api/prices/refresh?force=1", {
      headers: { authorization: "Bearer test-secret" },
    });

    const response = await refreshGet(request);

    expect(response.status).toBe(200);
    expect(mocks.refreshProductPrices).toHaveBeenCalledWith();
  });

  it("fails closed with 503 when the refresh throws", async () => {
    mocks.refreshProductPrices.mockRejectedValue(new Error("db down"));

    const response = await refreshGet(refreshRequest());

    expect(response.status).toBe(503);
  });
});
