import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyBulkPriceSetup,
  listProductPriceRows,
  setRowPriceSetup,
} from "@/lib/prices/admin-price-actions";
import { productPriceAdminEndpoints } from "./product-price-admin-endpoints";

vi.mock("@/lib/prices/admin-price-actions", () => ({
  setRowPriceSetup: vi.fn(),
  applyBulkPriceSetup: vi.fn(),
  listProductPriceRows: vi.fn(),
}));

const priceSetupHandler = productPriceAdminEndpoints[0].handler;
const bulkApplyHandler = productPriceAdminEndpoints[1].handler;
const productRowsHandler = productPriceAdminEndpoints[2].handler;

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

const sampleRow = {
  id: 11,
  key: "10-20",
  optionIds: [10, 20],
  optionLabels: [],
  displayLabel: "Size: 3.5 x 2",
  basePrice: 20,
  markupOverride: 2,
  priceOverride: null,
  fetchedAt: "2027-01-02T00:00:00.000Z",
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(setRowPriceSetup).mockResolvedValue({ ok: true, row: sampleRow });
  vi.mocked(applyBulkPriceSetup).mockResolvedValue({
    ok: true,
    count: 1,
    rows: [sampleRow],
  });
  vi.mocked(listProductPriceRows).mockResolvedValue({
    ok: true,
    rows: [sampleRow],
  });
});

describe("product-prices admin endpoints", () => {
  it("reject anonymous and customer sessions with 401", async () => {
    for (const handler of [
      priceSetupHandler,
      bulkApplyHandler,
      productRowsHandler,
    ]) {
      expect(
        (await handler(makeReq({ user: null, body: {} }) as never)).status
      ).toBe(401);
      expect(
        (
          await handler(
            makeReq({
              user: { collection: "customers", id: 2 },
              body: {},
            }) as never
          )
        ).status
      ).toBe(401);
    }
    expect(setRowPriceSetup).not.toHaveBeenCalled();
    expect(applyBulkPriceSetup).not.toHaveBeenCalled();
    expect(listProductPriceRows).not.toHaveBeenCalled();
  });

  it("validates price-setup input and calls the action with a parsed change", async () => {
    expect(
      (
        await priceSetupHandler(
          makeReq({ body: { rowId: "nope", mode: "default" } }) as never
        )
      ).status
    ).toBe(400);
    expect(
      (
        await priceSetupHandler(
          makeReq({ body: { rowId: 11, mode: "markup", markup: 0.5 } }) as never
        )
      ).status
    ).toBe(400);
    expect(
      (await priceSetupHandler(makeReq({ body: [] }) as never)).status
    ).toBe(400);
    expect(setRowPriceSetup).not.toHaveBeenCalled();

    const response = await priceSetupHandler(
      makeReq({ body: { rowId: 11, mode: "manual", price: "45.5" } }) as never
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, row: sampleRow });
    expect(setRowPriceSetup).toHaveBeenCalledWith(
      expect.objectContaining({
        rowId: 11,
        change: { mode: "manual", price: 45.5 },
      })
    );
  });

  it("validates bulk apply input and passes the filter + change", async () => {
    expect(
      (
        await bulkApplyHandler(
          makeReq({
            body: {
              productId: 7,
              filter: {},
              mode: "current",
            },
          }) as never
        )
      ).status
    ).toBe(400);
    expect(
      (
        await bulkApplyHandler(
          makeReq({
            body: {
              productId: 7,
              filter: { sides: [30] },
              mode: "markup",
            },
          }) as never
        )
      ).status
    ).toBe(400);
    expect(applyBulkPriceSetup).not.toHaveBeenCalled();

    const response = await bulkApplyHandler(
      makeReq({
        body: {
          productId: 7,
          filter: { sides: [30] },
          mode: "markup",
          markup: 2,
        },
      }) as never
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, count: 1 });
    expect(applyBulkPriceSetup).toHaveBeenCalledWith(
      expect.objectContaining({
        productId: 7,
        filter: { sides: [30] },
        change: { mode: "markup", markup: 2 },
      })
    );
  });

  it("lists product rows and passes through action failures", async () => {
    expect(
      (
        await productRowsHandler(
          makeReq({ body: { productId: "nope" } }) as never
        )
      ).status
    ).toBe(400);

    const response = await productRowsHandler(
      makeReq({ body: { productId: 7 } }) as never
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, rows: [sampleRow] });

    vi.mocked(listProductPriceRows).mockResolvedValueOnce({
      ok: false,
      status: 404,
      message: "Product not found",
    });
    const missing = await productRowsHandler(
      makeReq({ body: { productId: 7 } }) as never
    );
    expect(missing.status).toBe(404);
  });
});
