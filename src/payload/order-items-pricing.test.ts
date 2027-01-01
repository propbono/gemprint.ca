import { beforeEach, describe, expect, it, vi } from "vitest";
import { ValidationError } from "payload";
import { resolveCombinationRetailPrice } from "@/lib/prices/quote";
import {
  computeDiscountAmount,
  preserveReadOnlyOrderFields,
  recalculateOrderItems,
  validateDiscountValue,
} from "./order-items-pricing";

vi.mock("@/lib/prices/quote", () => ({
  resolveCombinationRetailPrice: vi.fn(),
}));

const PRODUCT = {
  id: 10,
  name: "Gloss Business Cards",
  active: true,
  category: 5,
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
      group: "sides",
      label: "Sides",
      values: [{ optionId: 200, value: "1 Side" }],
    },
    {
      group: "qty",
      label: "Quantity",
      values: [
        { optionId: 300, value: "100" },
        { optionId: 301, value: "250" },
      ],
    },
  ],
};

const CATEGORY = { id: 5, slug: "business-cards", designFee: 25 };

const PRICE_ROWS = [
  {
    id: 1,
    product: 10,
    optionIds: [100, 200, 300],
    basePrice: 50,
    priceOverride: null,
  },
  {
    id: 2,
    product: 10,
    optionIds: [100, 200, 301],
    basePrice: 80,
    priceOverride: 150,
  },
];

function makePayload(overrides?: {
  product?: Record<string, unknown>;
  priceRows?: unknown[];
  pricing?: unknown;
}) {
  const product = overrides?.product ?? PRODUCT;
  const priceRows = overrides?.priceRows ?? PRICE_ROWS;
  const pricing = overrides?.pricing ?? { defaultMarkup: 2 };

  const find = vi.fn(async (args: { collection: string }) => {
    switch (args.collection) {
      case "products":
        return { docs: [product] };
      case "product-categories":
        return { docs: [CATEGORY] };
      case "product-prices":
        return { docs: priceRows };
      default:
        throw new Error(`unexpected collection ${args.collection}`);
    }
  });
  const findGlobal = vi.fn(async () => pricing);
  return { find, findGlobal };
}

type HookArgs = Parameters<typeof recalculateOrderItems>[0];

function makeArgs(input: {
  data: Record<string, unknown>;
  originalDoc?: Record<string, unknown>;
  operation?: "create" | "update";
  payload?: ReturnType<typeof makePayload>;
}) {
  const payload = input.payload ?? makePayload();
  const req = { payload, user: { collection: "users", id: 9 } };
  return {
    data: input.data,
    originalDoc: input.originalDoc,
    operation: input.operation ?? "create",
    req,
  } as unknown as HookArgs;
}

function itemError(error: unknown): string {
  expect(error).toBeInstanceOf(ValidationError);
  const validationError = error as ValidationError;
  return validationError.data?.errors?.[0]?.message ?? "";
}

describe("computeDiscountAmount", () => {
  it("returns 0 for none, unknown types, and non-finite values", () => {
    expect(
      computeDiscountAmount({
        discountType: "none",
        discountValue: 20,
        subtotal: 100,
      })
    ).toBe(0);
    expect(
      computeDiscountAmount({
        discountType: undefined,
        discountValue: 20,
        subtotal: 100,
      })
    ).toBe(0);
    expect(
      computeDiscountAmount({
        discountType: "amount",
        discountValue: Number.NaN,
        subtotal: 100,
      })
    ).toBe(0);
    expect(
      computeDiscountAmount({
        discountType: "amount",
        discountValue: "20",
        subtotal: 100,
      })
    ).toBe(0);
  });

  it("clamps amount discounts to [0, subtotal]", () => {
    expect(
      computeDiscountAmount({
        discountType: "amount",
        discountValue: 20,
        subtotal: 100,
      })
    ).toBe(20);
    expect(
      computeDiscountAmount({
        discountType: "amount",
        discountValue: -5,
        subtotal: 100,
      })
    ).toBe(0);
    expect(
      computeDiscountAmount({
        discountType: "amount",
        discountValue: 500,
        subtotal: 100,
      })
    ).toBe(100);
  });

  it("computes percent discounts and rounds to cents", () => {
    expect(
      computeDiscountAmount({
        discountType: "percent",
        discountValue: 10,
        subtotal: 100,
      })
    ).toBe(10);
    expect(
      computeDiscountAmount({
        discountType: "percent",
        discountValue: 10,
        subtotal: 33.33,
      })
    ).toBe(3.33);
    expect(
      computeDiscountAmount({
        discountType: "percent",
        discountValue: 150,
        subtotal: 100,
      })
    ).toBe(100);
    expect(
      computeDiscountAmount({
        discountType: "percent",
        discountValue: -5,
        subtotal: 100,
      })
    ).toBe(0);
  });
});

describe("validateDiscountValue", () => {
  it("accepts any value when discount type is none", () => {
    expect(
      validateDiscountValue(null, { siblingData: { discountType: "none" } })
    ).toBe(true);
    expect(
      validateDiscountValue(-5, { siblingData: { discountType: "none" } })
    ).toBe(true);
  });

  it("requires a number when a discount type is selected", () => {
    expect(
      validateDiscountValue(null, { siblingData: { discountType: "amount" } })
    ).toMatch(/Enter a discount amount/);
    expect(
      validateDiscountValue(Number.NaN, {
        siblingData: { discountType: "amount" },
      })
    ).toMatch(/must be a number/);
  });

  it("rejects negative values", () => {
    expect(
      validateDiscountValue(-1, { siblingData: { discountType: "amount" } })
    ).toMatch(/cannot be negative/);
  });

  it("falls back to the stored discount type on partial updates", () => {
    expect(
      validateDiscountValue(-50, {
        siblingData: {},
        siblingDoc: { discountType: "amount" },
      })
    ).toMatch(/cannot be negative/);
    expect(
      validateDiscountValue(150, {
        siblingData: {},
        siblingDoc: { discountType: "percent" },
      })
    ).toMatch(/cannot exceed 100/);
    expect(
      validateDiscountValue(-5, {
        siblingData: { discountType: "none" },
        siblingDoc: { discountType: "amount" },
      })
    ).toBe(true);
  });

  it("rejects percent values over 100", () => {
    expect(
      validateDiscountValue(101, { siblingData: { discountType: "percent" } })
    ).toMatch(/cannot exceed 100/);
    expect(
      validateDiscountValue(100, { siblingData: { discountType: "percent" } })
    ).toBe(true);
  });
});

describe("recalculateOrderItems — price recompute", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(resolveCombinationRetailPrice).mockResolvedValue({
      price: 120,
      source: "sina",
      recorded: true,
    });
  });

  it("recomputes lineTotal/unitPrice from the stored matrix and ignores client prices", async () => {
    const args = makeArgs({
      data: {
        channel: "manual",
        items: [
          {
            product: 10,
            quantity: 100,
            options: { optionIds: [100, 200], labels: ["fake"] },
            unitPrice: 999,
            lineTotal: 999,
            designFee: 0,
            priceSource: "catalog",
            printFile: 77,
          },
        ],
        totals: { shipping: 10 },
      },
    });

    const result = (await recalculateOrderItems(args)) as {
      items: Record<string, unknown>[];
      totals: Record<string, number>;
    };

    expect(result.items[0]).toMatchObject({
      product: 10,
      quantity: 100,
      options: {
        optionIds: [100, 200],
        labels: ["3.5 x 2", "1 Side"],
      },
      unitPrice: 1,
      lineTotal: 100,
      designFee: 0,
      priceSource: "catalog",
      printFile: 77,
    });
    // subtotal 100 + shipping 10 -> HST 13% = 14.3 -> total 124.3
    expect(result.totals).toEqual({
      subtotal: 100,
      discount: 0,
      tax: 14.3,
      shipping: 10,
      total: 124.3,
    });
  });

  it("lets priceOverride win and splits the unit price for the quantity break", async () => {
    const result = (await recalculateOrderItems(
      makeArgs({
        data: {
          channel: "manual",
          items: [
            {
              product: 10,
              quantity: 250,
              options: { optionIds: [100, 200] },
              priceSource: "catalog",
            },
          ],
        },
      })
    )) as { items: Record<string, unknown>[] };

    expect(result.items[0]).toMatchObject({
      lineTotal: 150,
      unitPrice: 0.6,
    });
  });

  it("applies the category design fee when the design service is chosen", async () => {
    const result = (await recalculateOrderItems(
      makeArgs({
        data: {
          channel: "manual",
          items: [
            {
              product: 10,
              quantity: 100,
              options: { optionIds: [100, 200] },
              designFee: 999,
              priceSource: "catalog",
            },
          ],
          totals: {},
        },
      })
    )) as {
      items: Record<string, unknown>[];
      totals: Record<string, number>;
    };

    expect(result.items[0]).toMatchObject({
      lineTotal: 100,
      designFee: 25,
    });
    // subtotal = 100 + 25 = 125; HST 13% = 16.25; total = 141.25
    expect(result.totals).toEqual({
      subtotal: 125,
      discount: 0,
      tax: 16.25,
      shipping: 0,
      total: 141.25,
    });
  });

  it("rejects an illegal option id with a clear ValidationError", async () => {
    try {
      await recalculateOrderItems(
        makeArgs({
          data: {
            channel: "manual",
            items: [
              {
                product: 10,
                quantity: 100,
                options: { optionIds: [100, 999] },
                priceSource: "catalog",
              },
            ],
          },
        })
      );
      throw new Error("expected rejection");
    } catch (error) {
      expect(itemError(error)).toContain("Invalid selection");
    }
  });

  it("quotes a not-yet-cached combination through the shared service", async () => {
    const args = makeArgs({
      data: {
        channel: "manual",
        items: [
          {
            product: 10,
            quantity: 250,
            options: { optionIds: [100, 200] },
            priceSource: "catalog",
          },
        ],
      },
      payload: makePayload({ priceRows: [PRICE_ROWS[0]] }),
    });

    const result = (await recalculateOrderItems(args)) as {
      items: Record<string, unknown>[];
    };

    expect(resolveCombinationRetailPrice).toHaveBeenCalledWith(
      expect.objectContaining({
        product: expect.objectContaining({
          id: 10,
          sinaLiteProductId: "SKU-10",
        }),
        optionIds: [100, 200, 301],
      })
    );
    expect(result.items[0]).toMatchObject({ lineTotal: 120, unitPrice: 0.48 });
  });

  it("rejects a combination SinaLite cannot price", async () => {
    vi.mocked(resolveCombinationRetailPrice).mockResolvedValue({
      price: null,
      source: null,
    });
    const args = makeArgs({
      data: {
        channel: "manual",
        items: [
          {
            product: 10,
            quantity: 250,
            options: { optionIds: [100, 200] },
            priceSource: "catalog",
          },
        ],
      },
      payload: makePayload({ priceRows: [PRICE_ROWS[0]] }),
    });

    try {
      await recalculateOrderItems(args);
      throw new Error("expected rejection");
    } catch (error) {
      expect(itemError(error)).toContain("could not price");
    }
  });

  it("rejects an inactive product on create", async () => {
    const args = makeArgs({
      data: {
        channel: "manual",
        items: [
          {
            product: 10,
            quantity: 100,
            options: { optionIds: [100, 200] },
            priceSource: "catalog",
          },
        ],
      },
      payload: makePayload({ product: { ...PRODUCT, active: false } }),
    });

    try {
      await recalculateOrderItems(args);
      throw new Error("expected rejection");
    } catch (error) {
      expect(itemError(error)).toContain("no longer active");
    }
  });

  it("preserves manual-price items untouched and still totals them", async () => {
    const manualItem = {
      product: 10,
      quantity: 100,
      options: { optionIds: [100, 200], labels: ["3.5 x 2"] },
      unitPrice: 12.34,
      lineTotal: 1234,
      designFee: 0,
      priceSource: "manual",
    };
    const result = (await recalculateOrderItems(
      makeArgs({
        data: { channel: "manual", items: [manualItem], totals: {} },
      })
    )) as { items: Record<string, unknown>[]; totals: Record<string, number> };

    expect(result.items[0]).toEqual(manualItem);
    expect(result.totals.subtotal).toBe(1234);
  });

  it("skips site-checkout creates (checkout already re-priced those lines)", async () => {
    const data = {
      channel: "site",
      items: [
        {
          product: 10,
          quantity: 999,
          options: { optionIds: [999] },
          lineTotal: 42,
          priceSource: "catalog",
        },
      ],
      totals: { subtotal: 42, tax: 5.46, shipping: 0, total: 47.46 },
    };
    const payload = makePayload();
    const args = makeArgs({ data, operation: "create", payload });
    (args.req as unknown as { user: unknown }).user = null;
    const result = await recalculateOrderItems(args);
    expect(result).toBe(data);
    expect(payload.find).not.toHaveBeenCalled();
  });

  it("still validates an operator-created order even when channel is site", async () => {
    const args = makeArgs({
      data: {
        channel: "site",
        items: [
          {
            product: 10,
            quantity: 100,
            options: { optionIds: [100, 999] },
            priceSource: "catalog",
          },
        ],
      },
      operation: "create",
    });
    try {
      await recalculateOrderItems(args);
      throw new Error("expected rejection");
    } catch (error) {
      expect(itemError(error)).toContain("Invalid selection");
    }
  });

  it("does not revalidate unchanged historical items on a partial update", async () => {
    const original = {
      id: 7,
      channel: "manual",
      items: [
        {
          id: "row-1",
          product: 10,
          quantity: 100,
          options: { optionIds: [100, 200], labels: ["3.5 x 2", "1 Side"] },
          unitPrice: 1,
          lineTotal: 100,
          designFee: 0,
          priceSource: "catalog",
        },
      ],
      totals: { subtotal: 100, tax: 13, shipping: 0, total: 113 },
    };
    const payload = makePayload({ product: { ...PRODUCT, active: false } });
    const result = await recalculateOrderItems(
      makeArgs({
        data: { ...original, paymentStatus: "paid" },
        originalDoc: original,
        operation: "update",
        payload,
      })
    );
    expect(result).toEqual({ ...original, paymentStatus: "paid" });
    expect(payload.find).not.toHaveBeenCalled();
  });

  it("recomputes a changed item on update and recomputes totals", async () => {
    const original = {
      id: 7,
      channel: "manual",
      items: [
        {
          id: "row-1",
          product: 10,
          quantity: 100,
          options: { optionIds: [100, 200], labels: ["3.5 x 2", "1 Side"] },
          unitPrice: 1,
          lineTotal: 100,
          designFee: 0,
          priceSource: "catalog",
        },
      ],
      totals: { subtotal: 100, tax: 13, shipping: 0, total: 113 },
    };
    const result = (await recalculateOrderItems(
      makeArgs({
        data: {
          ...original,
          items: [
            {
              ...original.items[0],
              quantity: 250,
            },
          ],
        },
        originalDoc: original,
        operation: "update",
      })
    )) as { items: Record<string, unknown>[]; totals: Record<string, number> };

    expect(result.items[0]).toMatchObject({ lineTotal: 150, unitPrice: 0.6 });
    expect(result.totals.subtotal).toBe(150);
  });

  it("recomputes totals when an item line is removed on update", async () => {
    const original = {
      id: 7,
      channel: "manual",
      items: [
        {
          id: "row-1",
          product: 10,
          quantity: 100,
          options: { optionIds: [100, 200], labels: ["3.5 x 2", "1 Side"] },
          unitPrice: 1,
          lineTotal: 100,
          designFee: 0,
          priceSource: "catalog",
        },
        {
          id: "row-2",
          product: 10,
          quantity: 250,
          options: { optionIds: [100, 200], labels: ["3.5 x 2", "1 Side"] },
          unitPrice: 0.6,
          lineTotal: 150,
          designFee: 0,
          priceSource: "catalog",
        },
      ],
      totals: { subtotal: 250, tax: 32.5, shipping: 0, total: 282.5 },
    };
    const payload = makePayload();
    const result = (await recalculateOrderItems(
      makeArgs({
        data: { ...original, items: [original.items[0]] },
        originalDoc: original,
        operation: "update",
        payload,
      })
    )) as { items: Record<string, unknown>[]; totals: Record<string, number> };

    expect(payload.find).not.toHaveBeenCalled();
    expect(result.items).toHaveLength(1);
    expect(result.totals).toEqual({
      subtotal: 100,
      discount: 0,
      tax: 13,
      shipping: 0,
      total: 113,
    });
  });

  it("recomputes tax/total when only shipping changes on update", async () => {
    const original = {
      id: 7,
      channel: "manual",
      items: [
        {
          id: "row-1",
          product: 10,
          quantity: 100,
          options: { optionIds: [100, 200], labels: ["3.5 x 2", "1 Side"] },
          unitPrice: 1,
          lineTotal: 100,
          designFee: 0,
          priceSource: "catalog",
        },
      ],
      totals: { subtotal: 100, tax: 13, shipping: 0, total: 113 },
    };
    const payload = makePayload();
    const result = (await recalculateOrderItems(
      makeArgs({
        data: { ...original, totals: { shipping: 10 } },
        originalDoc: original,
        operation: "update",
        payload,
      })
    )) as { items: Record<string, unknown>[]; totals: Record<string, number> };

    expect(payload.find).not.toHaveBeenCalled();
    expect(result.items[0]).toEqual(original.items[0]);
    expect(result.totals).toEqual({
      subtotal: 100,
      discount: 0,
      tax: 14.3,
      shipping: 10,
      total: 124.3,
    });
  });

  it("recomputes totals with zero shipping when shipping is cleared on update", async () => {
    const original = {
      id: 7,
      channel: "manual",
      items: [
        {
          id: "row-1",
          product: 10,
          quantity: 100,
          options: { optionIds: [100, 200], labels: ["3.5 x 2", "1 Side"] },
          unitPrice: 1,
          lineTotal: 100,
          designFee: 0,
          priceSource: "catalog",
        },
      ],
      totals: { subtotal: 100, tax: 14.3, shipping: 10, total: 124.3 },
    };
    const payload = makePayload();
    const result = (await recalculateOrderItems(
      makeArgs({
        data: { ...original, totals: { shipping: null } },
        originalDoc: original,
        operation: "update",
        payload,
      })
    )) as { items: Record<string, unknown>[]; totals: Record<string, number> };

    expect(payload.find).not.toHaveBeenCalled();
    expect(result.items[0]).toEqual(original.items[0]);
    expect(result.totals).toEqual({
      subtotal: 100,
      discount: 0,
      tax: 13,
      shipping: 0,
      total: 113,
    });
  });

  it("uses zero shipping when an item edit coincides with cleared shipping", async () => {
    const original = {
      id: 7,
      channel: "manual",
      items: [
        {
          id: "row-1",
          product: 10,
          quantity: 100,
          options: { optionIds: [100, 200], labels: ["3.5 x 2", "1 Side"] },
          unitPrice: 1,
          lineTotal: 100,
          designFee: 0,
          priceSource: "catalog",
        },
      ],
      totals: { subtotal: 100, tax: 14.3, shipping: 10, total: 124.3 },
    };
    const result = (await recalculateOrderItems(
      makeArgs({
        data: {
          ...original,
          items: [{ ...original.items[0], quantity: 250 }],
          totals: { shipping: null },
        },
        originalDoc: original,
        operation: "update",
      })
    )) as { items: Record<string, unknown>[]; totals: Record<string, number> };

    expect(result.items[0]).toMatchObject({ lineTotal: 150, unitPrice: 0.6 });
    expect(result.totals).toEqual({
      subtotal: 150,
      discount: 0,
      tax: 19.5,
      shipping: 0,
      total: 169.5,
    });
  });

  it("applies a fixed-amount order discount on create", async () => {
    const result = (await recalculateOrderItems(
      makeArgs({
        data: {
          channel: "manual",
          items: [
            {
              product: 10,
              quantity: 1,
              lineTotal: 100,
              designFee: 0,
              priceSource: "manual",
            },
          ],
          discountType: "amount",
          discountValue: 20,
          totals: { shipping: 10 },
        },
      })
    )) as { totals: Record<string, number> };

    expect(result.totals).toEqual({
      subtotal: 100,
      discount: 20,
      tax: 11.7,
      shipping: 10,
      total: 101.7,
    });
  });

  it("applies a percent order discount and rounds to cents", async () => {
    const result = (await recalculateOrderItems(
      makeArgs({
        data: {
          channel: "manual",
          items: [
            {
              product: 10,
              quantity: 1,
              lineTotal: 33.33,
              designFee: 0,
              priceSource: "manual",
            },
          ],
          discountType: "percent",
          discountValue: 10,
          totals: { shipping: 0 },
        },
      })
    )) as { totals: Record<string, number> };

    expect(result.totals).toEqual({
      subtotal: 33.33,
      discount: 3.33,
      tax: 3.9,
      shipping: 0,
      total: 33.9,
    });
  });

  it("caps an amount discount at the subtotal", async () => {
    const result = (await recalculateOrderItems(
      makeArgs({
        data: {
          channel: "manual",
          items: [
            {
              product: 10,
              quantity: 1,
              lineTotal: 100,
              designFee: 0,
              priceSource: "manual",
            },
          ],
          discountType: "amount",
          discountValue: 500,
          totals: { shipping: 0 },
        },
      })
    )) as { totals: Record<string, number> };

    expect(result.totals).toEqual({
      subtotal: 100,
      discount: 100,
      tax: 0,
      shipping: 0,
      total: 0,
    });
  });

  it("recomputes totals when only the discount changes on update", async () => {
    const original = {
      id: 7,
      channel: "manual",
      items: [
        {
          id: "row-1",
          product: 10,
          quantity: 1,
          lineTotal: 100,
          designFee: 0,
          priceSource: "manual",
        },
      ],
      totals: { subtotal: 100, discount: 0, tax: 13, shipping: 0, total: 113 },
    };
    const payload = makePayload();
    const result = (await recalculateOrderItems(
      makeArgs({
        data: { ...original, discountType: "percent", discountValue: 10 },
        originalDoc: original,
        operation: "update",
        payload,
      })
    )) as { totals: Record<string, number> };

    expect(payload.find).not.toHaveBeenCalled();
    expect(result.totals).toEqual({
      subtotal: 100,
      discount: 10,
      tax: 11.7,
      shipping: 0,
      total: 101.7,
    });
  });

  it("recomputes totals when a partial update changes only the discount without an items payload", async () => {
    const original = {
      id: 7,
      channel: "manual",
      discountType: "none",
      items: [
        {
          id: "row-1",
          product: 10,
          quantity: 1,
          lineTotal: 100,
          designFee: 0,
          priceSource: "manual",
        },
      ],
      totals: { subtotal: 100, discount: 0, tax: 13, shipping: 0, total: 113 },
    };
    const payload = makePayload();
    const result = (await recalculateOrderItems(
      makeArgs({
        data: { discountType: "percent", discountValue: 10 },
        originalDoc: original,
        operation: "update",
        payload,
      })
    )) as { totals: Record<string, number>; items?: unknown };

    expect(payload.find).not.toHaveBeenCalled();
    expect(result.items).toBeUndefined();
    expect(result.totals).toEqual({
      subtotal: 100,
      discount: 10,
      tax: 11.7,
      shipping: 0,
      total: 101.7,
    });
  });

  it("recomputes totals when a partial update changes only shipping without an items payload", async () => {
    const original = {
      id: 7,
      channel: "manual",
      items: [
        {
          id: "row-1",
          product: 10,
          quantity: 1,
          lineTotal: 100,
          designFee: 0,
          priceSource: "manual",
        },
      ],
      totals: { subtotal: 100, discount: 0, tax: 13, shipping: 0, total: 113 },
    };
    const payload = makePayload();
    const result = (await recalculateOrderItems(
      makeArgs({
        data: { totals: { shipping: 10 } },
        originalDoc: original,
        operation: "update",
        payload,
      })
    )) as { totals: Record<string, number>; items?: unknown };

    expect(payload.find).not.toHaveBeenCalled();
    expect(result.items).toBeUndefined();
    expect(result.totals).toEqual({
      subtotal: 100,
      discount: 0,
      tax: 14.3,
      shipping: 10,
      total: 124.3,
    });
  });

  it("leaves unrelated partial updates untouched when items are absent", async () => {
    const original = {
      id: 7,
      channel: "manual",
      items: [
        {
          id: "row-1",
          product: 10,
          quantity: 1,
          lineTotal: 100,
          designFee: 0,
          priceSource: "manual",
        },
      ],
      totals: { subtotal: 100, discount: 0, tax: 13, shipping: 0, total: 113 },
    };
    const data = { paymentStatus: "paid" };
    const payload = makePayload();
    const result = await recalculateOrderItems(
      makeArgs({
        data,
        originalDoc: original,
        operation: "update",
        payload,
      })
    );

    expect(payload.find).not.toHaveBeenCalled();
    expect(result).toBe(data);
  });

  it("inherits the existing discount type when an update supplies only the value", async () => {
    const original = {
      id: 7,
      channel: "manual",
      discountType: "amount",
      discountValue: 20,
      items: [
        {
          id: "row-1",
          product: 10,
          quantity: 1,
          lineTotal: 100,
          designFee: 0,
          priceSource: "manual",
        },
      ],
      totals: {
        subtotal: 100,
        discount: 20,
        tax: 10.4,
        shipping: 0,
        total: 90.4,
      },
    };
    const payload = makePayload();
    const result = (await recalculateOrderItems(
      makeArgs({
        data: { ...original, discountValue: 10 },
        originalDoc: original,
        operation: "update",
        payload,
      })
    )) as { totals: Record<string, number> };

    expect(payload.find).not.toHaveBeenCalled();
    expect(result.totals).toEqual({
      subtotal: 100,
      discount: 10,
      tax: 11.7,
      shipping: 0,
      total: 101.7,
    });
  });

  it("leaves storefront creates untouched even when discount fields are present", async () => {
    const data = {
      channel: "site",
      items: [
        {
          product: 10,
          quantity: 999,
          options: { optionIds: [999] },
          lineTotal: 42,
          priceSource: "catalog",
        },
      ],
      discountType: "amount",
      discountValue: 999,
      totals: { subtotal: 42, tax: 5.46, shipping: 0, total: 47.46 },
    };
    const payload = makePayload();
    const args = makeArgs({ data, operation: "create", payload });
    (args.req as unknown as { user: unknown }).user = null;
    const result = await recalculateOrderItems(args);
    expect(result).toBe(data);
    expect(payload.find).not.toHaveBeenCalled();
  });
});

describe("preserveReadOnlyOrderFields", () => {
  it("restores missing or cleared read-only system fields on update", () => {
    const originalDoc = {
      id: 7,
      invoiceStatus: "PAID",
      waveInvoiceId: "wave-1",
      waveInvoiceNumber: "GEM-Invoice-0001",
      waveInvoiceUrl: "https://wave/view",
      wavePdfUrl: "https://wave/pdf",
      waveInvoicedAt: "2026-01-01",
      wavePaymentId: "pay-1",
      wavePaymentRecordedAt: "2026-01-02",
      waveStatusSyncedAt: "2026-01-03",
      paymentReference: "pi_123",
      paymentGross: 113,
      paymentFee: 3.5,
      paidAt: "2026-01-02",
      statusBeforeHold: "quote",
      createdBy: 9,
      totals: { subtotal: 100, discount: 0, tax: 13, shipping: 5, total: 118 },
    };

    const result = preserveReadOnlyOrderFields({
      data: {
        invoiceStatus: null,
        waveInvoiceId: undefined,
        paymentGross: null,
        totals: { shipping: 5 },
      },
      originalDoc,
      operation: "update",
      req: {},
    } as unknown as Parameters<
      typeof preserveReadOnlyOrderFields
    >[0]) as Record<string, unknown>;

    expect(result.invoiceStatus).toBe("PAID");
    expect(result.waveInvoiceId).toBe("wave-1");
    expect(result.waveInvoiceNumber).toBe("GEM-Invoice-0001");
    expect(result.paymentReference).toBe("pi_123");
    expect(result.paymentGross).toBe(113);
    expect(result.statusBeforeHold).toBe("quote");
    expect(result.createdBy).toBe(9);
    expect(result.totals).toEqual({
      subtotal: 100,
      discount: 0,
      tax: 13,
      shipping: 5,
      total: 118,
    });
  });

  it("restores a missing derived totals.discount but keeps operator-entered discount fields", () => {
    const originalDoc = {
      id: 7,
      discountType: "amount",
      discountValue: 20,
      discountReason: "loyalty",
      totals: {
        subtotal: 100,
        discount: 20,
        tax: 11.7,
        shipping: 0,
        total: 101.7,
      },
    };

    const result = preserveReadOnlyOrderFields({
      data: {
        discountType: "percent",
        discountValue: 10,
        discountReason: "repeat order",
        totals: { shipping: 0 },
      },
      originalDoc,
      operation: "update",
      req: {},
    } as unknown as Parameters<
      typeof preserveReadOnlyOrderFields
    >[0]) as Record<string, unknown>;

    // Operator-editable fields are never clobbered.
    expect(result.discountType).toBe("percent");
    expect(result.discountValue).toBe(10);
    expect(result.discountReason).toBe("repeat order");
    // The derived amount is restored when omitted (recalculateOrderItems
    // recomputes it from the new type/value later in the hook chain).
    expect((result.totals as Record<string, unknown>).discount).toBe(20);
  });

  it("does nothing on create", () => {
    const data = { invoiceStatus: "none" };
    const result = preserveReadOnlyOrderFields({
      data,
      operation: "create",
      req: {},
    } as unknown as Parameters<typeof preserveReadOnlyOrderFields>[0]);
    expect(result).toBe(data);
  });
});
