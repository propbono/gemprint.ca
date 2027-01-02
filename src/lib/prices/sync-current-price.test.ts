import { describe, expect, it, vi } from "vitest";
import { syncProductPriceRow } from "./sync-current-price";

function fakePayload(row: unknown, product: unknown) {
  const update = vi.fn(async ({ data }) => ({ id: 10, ...data }));
  return {
    update,
    findByID: vi.fn(async ({ collection }: { collection: string }) => {
      if (collection === "product-prices") return row;
      if (collection === "products") return product;
      return null;
    }),
  };
}

const row = {
  id: 10,
  product: 1,
  key: "4-9",
  optionIds: [4, 9],
  basePrice: 10,
  priceOverride: 25,
  markupOverride: 2.5,
};

const product = {
  id: 1,
  name: "Business Cards",
  sinaLiteProductId: "2",
  optionGroups: [
    {
      group: "size",
      label: "Size",
      values: [{ optionId: 4, value: "3.5 x 2" }],
    },
    {
      group: "qty",
      label: "Quantity",
      values: [
        { optionId: 9, value: "250" },
        { optionId: 10, value: "500" },
      ],
    },
  ],
};

describe("syncProductPriceRow", () => {
  it("re-quotes from SinaLite and updates basePrice and labels while preserving overrides", async () => {
    const payload = fakePayload(row, product);
    const fetchPrice = vi.fn(async () => 20.5);

    const result = await syncProductPriceRow({
      payload: payload as never,
      rowId: 10,
      fetchPrice,
      now: new Date("2026-01-12T00:00:00.000Z"),
    });

    expect(fetchPrice).toHaveBeenCalledWith("2", [4, 9]);
    expect(result).toMatchObject({
      ok: true,
      basePrice: 20.5,
      fetchedAt: "2026-01-12T00:00:00.000Z",
      displayLabel: "Size: 3.5 x 2, Quantity: 250",
      productName: "Business Cards",
      priceOverride: 25,
      markupOverride: 2.5,
    });
    expect(payload.update).toHaveBeenCalledWith({
      collection: "product-prices",
      id: 10,
      data: expect.objectContaining({
        basePrice: 20.5,
        fetchedAt: "2026-01-12T00:00:00.000Z",
        displayLabel: "Size: 3.5 x 2, Quantity: 250",
        productName: "Business Cards",
      }),
      depth: 0,
      overrideAccess: true,
    });
    const updateData = payload.update.mock.calls[0][0].data;
    expect(updateData).not.toHaveProperty("markupOverride");
    expect(updateData).not.toHaveProperty("priceOverride");
  });

  it("does not create a priceOverride from markupOverride on sync", async () => {
    const payload = fakePayload(
      { ...row, priceOverride: null, markupOverride: 2.5 },
      product
    );
    const fetchPrice = vi.fn(async () => 20.5);

    const result = await syncProductPriceRow({
      payload: payload as never,
      rowId: 10,
      fetchPrice,
      now: new Date("2026-01-12T00:00:00.000Z"),
    });

    expect(result).toMatchObject({
      ok: true,
      basePrice: 20.5,
      priceOverride: null,
      markupOverride: 2.5,
    });
    const updateData = payload.update.mock.calls[0][0].data;
    expect(updateData).not.toHaveProperty("priceOverride");
    expect(updateData).not.toHaveProperty("markupOverride");
  });

  it("re-quotes the combination from the edited key rather than stale optionIds", async () => {
    const payload = fakePayload(
      { ...row, key: "4-10", optionIds: [4, 9] },
      product
    );
    const fetchPrice = vi.fn(async () => 20);

    const result = await syncProductPriceRow({
      payload: payload as never,
      rowId: 10,
      fetchPrice,
      now: new Date("2026-01-12T00:00:00.000Z"),
    });

    expect(fetchPrice).toHaveBeenCalledWith("2", [4, 10]);
    expect(result).toMatchObject({
      ok: true,
      displayLabel: "Size: 3.5 x 2, Quantity: 500",
    });
    expect(payload.update.mock.calls[0][0].data).toMatchObject({
      optionIds: [4, 10],
    });
  });

  it("returns 422 when SinaLite cannot price the combination", async () => {
    const payload = fakePayload(row, product);
    const result = await syncProductPriceRow({
      payload: payload as never,
      rowId: 10,
      fetchPrice: vi.fn(async () => null),
    });
    expect(result).toEqual({
      ok: false,
      status: 422,
      message: "SinaLite could not price this combination right now",
    });
    expect(payload.update).not.toHaveBeenCalled();
  });

  it("returns 404 for a missing row, product or SKU", async () => {
    await expect(
      syncProductPriceRow({
        payload: fakePayload(null, product) as never,
        rowId: 10,
        fetchPrice: vi.fn(async () => 10),
      })
    ).resolves.toMatchObject({ ok: false, status: 404 });

    await expect(
      syncProductPriceRow({
        payload: fakePayload(row, {
          ...product,
          sinaLiteProductId: "",
        }) as never,
        rowId: 10,
        fetchPrice: vi.fn(async () => 10),
      })
    ).resolves.toMatchObject({ ok: false, status: 404 });
  });

  it("returns 400 when the row has no option ids to quote", async () => {
    const payload = fakePayload({ ...row, optionIds: null, key: "" }, product);
    const result = await syncProductPriceRow({
      payload: payload as never,
      rowId: 10,
      fetchPrice: vi.fn(async () => 10),
    });
    expect(result).toMatchObject({ ok: false, status: 400 });
  });
});
