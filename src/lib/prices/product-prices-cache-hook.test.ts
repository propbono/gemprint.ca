import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  bumpPriceRowsVersion: vi.fn(async () => {}),
  revalidateStorefrontCache: vi.fn(async () => {}),
}));

vi.mock("./cache", () => ({
  bumpPriceRowsVersion: mocks.bumpPriceRowsVersion,
}));

vi.mock("@/lib/storefront-revalidate", () => ({
  revalidateStorefrontCache: mocks.revalidateStorefrontCache,
}));

import { ProductPrices } from "@/collections/ProductPrices";

type HookArgs = {
  doc?: unknown;
  previousDoc?: unknown;
  req?: unknown;
};

function afterChange() {
  return ProductPrices.hooks?.afterChange?.[0] as (
    args: HookArgs
  ) => Promise<unknown>;
}

function afterDelete() {
  return ProductPrices.hooks?.afterDelete?.[0] as (
    args: HookArgs
  ) => Promise<unknown>;
}

beforeEach(() => {
  mocks.bumpPriceRowsVersion.mockClear();
  mocks.revalidateStorefrontCache.mockClear();
});

describe("ProductPrices shared-cache invalidation", () => {
  it("bumps the product's cache version on every afterChange write", async () => {
    await afterChange()({
      doc: {
        product: 7,
        basePrice: 12,
        priceOverride: null,
        manuallyEdited: false,
      },
      previousDoc: undefined,
      req: { user: null },
    });
    expect(mocks.bumpPriceRowsVersion).toHaveBeenCalledWith(7);
    expect(mocks.revalidateStorefrontCache).not.toHaveBeenCalled();

    await afterChange()({
      doc: {
        product: 7,
        basePrice: 14,
        priceOverride: null,
        manuallyEdited: false,
      },
      previousDoc: {
        product: 7,
        basePrice: 12,
        priceOverride: null,
        manuallyEdited: false,
      },
      req: { user: null },
    });
    expect(mocks.bumpPriceRowsVersion).toHaveBeenCalledTimes(2);
  });

  it("bumps the version on delete and accepts a populated product relation", async () => {
    await afterDelete()({
      doc: { product: { id: 9 }, priceOverride: 25, manuallyEdited: true },
      req: { user: { collection: "users", role: "operator" } },
    });
    expect(mocks.bumpPriceRowsVersion).toHaveBeenCalledWith(9);
  });

  it("does nothing when the row has no product", async () => {
    await afterChange()({ doc: {}, previousDoc: undefined, req: {} });
    expect(mocks.bumpPriceRowsVersion).not.toHaveBeenCalled();
  });
});
