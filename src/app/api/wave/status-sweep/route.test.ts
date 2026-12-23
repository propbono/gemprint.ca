import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  sweepWaveInvoiceStatuses: vi.fn(),
}));

vi.mock("@/lib/wave/service", () => ({
  sweepWaveInvoiceStatuses: mocks.sweepWaveInvoiceStatuses,
}));

import { GET as statusSweepGet } from "./route";

function sweepRequest(authorization = "Bearer test-secret") {
  return new Request("http://localhost/api/wave/status-sweep", {
    headers: { authorization },
  });
}

beforeEach(() => {
  vi.stubEnv("WAVE_INVOICING_ENABLED", "true");
  process.env.CRON_SECRET = "test-secret";
  mocks.sweepWaveInvoiceStatuses.mockResolvedValue({
    active: true,
    checked: 2,
    updated: 1,
    errors: 0,
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  process.env.CRON_SECRET = undefined;
  mocks.sweepWaveInvoiceStatuses.mockReset();
});

describe("Wave invoice status sweep cron", () => {
  it("returns the checked/updated/errors summary", async () => {
    const response = await statusSweepGet(sweepRequest());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      checked: 2,
      updated: 1,
      errors: 0,
    });
    expect(mocks.sweepWaveInvoiceStatuses).toHaveBeenCalledTimes(1);
  });

  it("rejects a missing or wrong cron secret with 401", async () => {
    expect((await statusSweepGet(sweepRequest("Bearer wrong"))).status).toBe(
      401
    );
    expect((await statusSweepGet(sweepRequest(""))).status).toBe(401);
    expect(mocks.sweepWaveInvoiceStatuses).not.toHaveBeenCalled();
  });

  it("returns 404 and makes no Wave call when the flag is off", async () => {
    vi.stubEnv("WAVE_INVOICING_ENABLED", "");

    const response = await statusSweepGet(sweepRequest());

    expect(response.status).toBe(404);
    expect(mocks.sweepWaveInvoiceStatuses).not.toHaveBeenCalled();
  });

  it("returns 404 when Wave is flagged on but unconfigured", async () => {
    mocks.sweepWaveInvoiceStatuses.mockResolvedValue({ active: false });

    const response = await statusSweepGet(sweepRequest());

    expect(response.status).toBe(404);
  });

  it("fails closed with 503 when the sweep query is unreachable", async () => {
    mocks.sweepWaveInvoiceStatuses.mockRejectedValue(new Error("db down"));

    const response = await statusSweepGet(sweepRequest());

    expect(response.status).toBe(503);
  });
});
