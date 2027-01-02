import { resolveCombinationRetailPrice } from "@/lib/prices/quote";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { orderQuoteEndpoints } from "./order-quote-endpoints";

vi.mock("@/lib/prices/quote", () => ({
  resolveCombinationRetailPrice: vi.fn(),
}));

const PRODUCT = {
  id: 10,
  name: "Gloss Business Cards",
  active: true,
  sinaLiteProductId: "SKU-10",
  markup: null,
  minQuantity: 100,
  maxQuantity: 500,
  optionGroups: [
    {
      group: "size",
      label: "Size",
      values: [{ optionId: 100, value: "3.5 x 2" }],
    },
    {
      group: "qty",
      label: "Quantity",
      values: [{ optionId: 300, value: "100" }],
    },
  ],
};

function makePayload(product: Record<string, unknown> | null = PRODUCT) {
  const findByID = vi.fn(async () => product);
  const findGlobal = vi.fn(async () => ({ defaultMarkup: 2 }));
  return { findByID, findGlobal };
}

function makeReq(
  overrides: {
    user?: { collection: string } | null;
    body?: unknown;
    payload?: ReturnType<typeof makePayload>;
  } = {}
) {
  const payload = overrides.payload ?? makePayload();
  return {
    payload,
    user:
      overrides.user === undefined
        ? { collection: "users", id: 9 }
        : overrides.user,
    json: vi.fn(async () => overrides.body),
  };
}

const endpoint = orderQuoteEndpoints[0];
const handler = endpoint.handler;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(resolveCombinationRetailPrice).mockResolvedValue({
    price: 120,
    source: "sina",
    recorded: true,
  });
});

describe("order quote-item endpoint", () => {
  it("returns 401 for an anonymous request", async () => {
    const response = await handler(
      makeReq({
        user: null,
        body: { productId: 10, optionIds: [100], quantity: 100 },
      }) as never
    );
    expect(response.status).toBe(401);
    expect(resolveCombinationRetailPrice).not.toHaveBeenCalled();
  });

  it("quotes the combination through the shared service and returns the price", async () => {
    const response = await handler(
      makeReq({
        body: { productId: 10, optionIds: [100], quantity: 100 },
      }) as never
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      ok: boolean;
      lineTotal: number;
      unitPrice: number;
    };
    expect(body).toEqual({ ok: true, lineTotal: 120, unitPrice: 1.2 });
    expect(resolveCombinationRetailPrice).toHaveBeenCalledWith(
      expect.objectContaining({
        product: expect.objectContaining({
          id: 10,
          sinaLiteProductId: "SKU-10",
        }),
        optionIds: [100, 300],
        markup: 2,
      })
    );
  });

  it("quotes an inactive product for an authenticated operator", async () => {
    const response = await handler(
      makeReq({
        payload: makePayload({ ...PRODUCT, active: false }),
        body: { productId: 10, optionIds: [100], quantity: 100 },
      }) as never
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true,
      lineTotal: 120,
      unitPrice: 1.2,
    });
    expect(resolveCombinationRetailPrice).toHaveBeenCalledTimes(1);
  });

  it("returns 400 for a malformed body", async () => {
    const response = await handler(
      makeReq({ body: { productId: "x", quantity: 0 } }) as never
    );
    expect(response.status).toBe(400);
    expect(resolveCombinationRetailPrice).not.toHaveBeenCalled();
  });

  it("returns 422 when the service cannot price the combination", async () => {
    vi.mocked(resolveCombinationRetailPrice).mockResolvedValue({
      price: null,
      source: null,
    });
    const response = await handler(
      makeReq({
        body: { productId: 10, optionIds: [100], quantity: 100 },
      }) as never
    );
    expect(response.status).toBe(422);
  });
});
