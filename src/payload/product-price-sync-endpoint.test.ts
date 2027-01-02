import { beforeEach, describe, expect, it, vi } from "vitest";
import { syncProductPriceRow } from "@/lib/prices/sync-current-price";
import { productPriceSyncEndpoints } from "./product-price-sync-endpoint";

vi.mock("@/lib/prices/sync-current-price", () => ({
  syncProductPriceRow: vi.fn(),
}));

const endpoint = productPriceSyncEndpoints[0];
const handler = endpoint.handler;

function makeReq(overrides: { user?: unknown; body?: unknown } = {}) {
  return {
    payload: {},
    user:
      overrides.user === undefined
        ? { collection: "users", id: 9, role: "operator" }
        : overrides.user,
    json: vi.fn(async () => overrides.body),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(syncProductPriceRow).mockResolvedValue({
    ok: true,
    basePrice: 20.5,
    fetchedAt: "2026-01-12T00:00:00.000Z",
    optionLabels: [],
    displayLabel: "Size: 3.5 x 2",
    productName: "Business Cards",
    priceOverride: null,
    markupOverride: null,
  });
});

describe("product-prices sync-current endpoint", () => {
  it("returns 401 for anonymous and customer sessions", async () => {
    expect((await handler(makeReq({ user: null }) as never)).status).toBe(401);
    expect(
      (
        await handler(
          makeReq({ user: { collection: "customers", id: 2 } }) as never
        )
      ).status
    ).toBe(401);
    expect(syncProductPriceRow).not.toHaveBeenCalled();
  });

  it("validates the row id and syncs the row for an operator", async () => {
    expect(
      (await handler(makeReq({ body: { id: "nope" } }) as never)).status
    ).toBe(400);

    const response = await handler(makeReq({ body: { id: 10 } }) as never);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      ok: true,
      basePrice: 20.5,
    });
    expect(syncProductPriceRow).toHaveBeenCalledWith(
      expect.objectContaining({ rowId: 10 })
    );
  });

  it("passes through 422 when SinaLite cannot price the row", async () => {
    vi.mocked(syncProductPriceRow).mockResolvedValueOnce({
      ok: false,
      status: 422,
      message: "SinaLite could not price this combination right now",
    });
    const response = await handler(makeReq({ body: { id: 10 } }) as never);
    expect(response.status).toBe(422);
  });
});
