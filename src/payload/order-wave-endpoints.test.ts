import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createWaveInvoiceForOrder: vi.fn(),
  recordWavePaymentForOrder: vi.fn(),
  syncWaveInvoiceStatusForOrder: vi.fn(),
}));

vi.mock("@/lib/wave/service", () => ({
  createWaveInvoiceForOrder: mocks.createWaveInvoiceForOrder,
  recordWavePaymentForOrder: mocks.recordWavePaymentForOrder,
  syncWaveInvoiceStatusForOrder: mocks.syncWaveInvoiceStatusForOrder,
}));

import { orderWaveEndpoints } from "./order-wave-endpoints";

function endpoint(path: string) {
  const found = orderWaveEndpoints.find((candidate) => candidate.path === path);
  if (!found) throw new Error(`missing endpoint ${path}`);
  return found;
}

function makeReq(
  id: string | number,
  user: { collection: string; role?: string } | null = {
    collection: "users",
    role: "operator",
  }
) {
  return { routeParams: { id }, user } as unknown as Parameters<
    (typeof orderWaveEndpoints)[number]["handler"]
  >[0];
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("POST /api/orders/:id/wave-status", () => {
  const waveStatus = endpoint("/:id/wave-status");

  it("rejects anonymous and customer callers with 401", async () => {
    const anonymous = await waveStatus.handler(makeReq(7, null));
    expect(anonymous.status).toBe(401);
    const customer = await waveStatus.handler(
      makeReq(7, { collection: "customers" })
    );
    expect(customer.status).toBe(401);
    expect(mocks.syncWaveInvoiceStatusForOrder).not.toHaveBeenCalled();
  });

  it("refreshes the status for an operator and returns it", async () => {
    mocks.syncWaveInvoiceStatusForOrder.mockResolvedValue({
      ok: true,
      invoiceStatus: "PAID",
      changed: true,
      reason: null,
    });

    const response = await waveStatus.handler(makeReq(7));

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      ok: true,
      invoiceStatus: "PAID",
      changed: true,
    });
    expect(mocks.syncWaveInvoiceStatusForOrder).toHaveBeenCalledWith("7");
  });

  it("returns a clear message when nothing changed (inert flag)", async () => {
    mocks.syncWaveInvoiceStatusForOrder.mockResolvedValue({
      ok: true,
      invoiceStatus: "SENT",
      changed: false,
      reason: "Wave invoicing is disabled (WAVE_INVOICING_ENABLED is not set).",
    });

    const response = await waveStatus.handler(makeReq(7));

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      ok: true,
      changed: false,
      message:
        "Wave invoicing is disabled (WAVE_INVOICING_ENABLED is not set).",
    });
  });

  it("returns 400 with the error message on failure", async () => {
    mocks.syncWaveInvoiceStatusForOrder.mockResolvedValue({
      ok: false,
      error: "order not found",
    });

    const response = await waveStatus.handler(makeReq(7));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      ok: false,
      message: "order not found",
    });
  });
});

describe("existing wave endpoints keep their guards", () => {
  it("rejects unauthenticated invoice and payment calls", async () => {
    for (const path of ["/:id/wave-invoice", "/:id/wave-payment"]) {
      const response = await endpoint(path).handler(makeReq(7, null));
      expect(response.status).toBe(401);
    }
  });
});
