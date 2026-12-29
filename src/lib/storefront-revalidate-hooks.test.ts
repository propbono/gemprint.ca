import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  revalidateStorefrontCache: vi.fn(async () => {}),
}));

vi.mock("@/lib/storefront-revalidate", () => ({
  revalidateStorefrontCache: mocks.revalidateStorefrontCache,
}));

import { ProductCategories } from "@/collections/ProductCategories";
import { Products } from "@/collections/Products";
import { Pricing } from "@/globals/Pricing";

beforeEach(() => {
  mocks.revalidateStorefrontCache.mockClear();
});

describe("storefront cache invalidation hooks", () => {
  it("Products invalidates the cached storefront on change and delete", async () => {
    const hooks = Products.hooks;
    expect(hooks?.afterChange).toHaveLength(1);
    expect(hooks?.afterDelete).toHaveLength(1);
    await (hooks?.afterChange?.[0] as () => Promise<unknown>)();
    await (hooks?.afterDelete?.[0] as () => Promise<unknown>)();
    expect(mocks.revalidateStorefrontCache).toHaveBeenCalledTimes(2);
  });

  it("ProductCategories invalidates the cached storefront on change and delete", async () => {
    const hooks = ProductCategories.hooks;
    expect(hooks?.afterChange).toHaveLength(1);
    expect(hooks?.afterDelete).toHaveLength(1);
    await (hooks?.afterChange?.[0] as () => Promise<unknown>)();
    await (hooks?.afterDelete?.[0] as () => Promise<unknown>)();
    expect(mocks.revalidateStorefrontCache).toHaveBeenCalledTimes(2);
  });

  it("Pricing invalidates the cached storefront when a storefront field changes", async () => {
    const hooks = Pricing.hooks;
    expect(hooks?.afterChange).toHaveLength(1);
    await (hooks?.afterChange?.[0] as (args: unknown) => Promise<unknown>)({
      previousDoc: { defaultMarkup: 1.6 },
      doc: { defaultMarkup: 1.8 },
    });
    expect(mocks.revalidateStorefrontCache).toHaveBeenCalledTimes(1);
  });

  it("Pricing skips invalidation for nightly price-refresh bookkeeping", async () => {
    const hooks = Pricing.hooks;
    await (hooks?.afterChange?.[0] as (args: unknown) => Promise<unknown>)({
      previousDoc: {
        defaultMarkup: 1.6,
        lastPriceRefreshAt: null,
        priceRefreshCursor: null,
        priceFromCursor: null,
      },
      doc: {
        defaultMarkup: 1.6,
        lastPriceRefreshAt: "2026-01-16T07:00:00.000Z",
        priceRefreshCursor: "4821",
        priceFromCursor: "55:0",
      },
    });
    expect(mocks.revalidateStorefrontCache).not.toHaveBeenCalled();
  });
});
