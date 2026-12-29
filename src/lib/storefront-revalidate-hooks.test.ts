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

  it("Pricing invalidates the cached storefront on change", async () => {
    const hooks = Pricing.hooks;
    expect(hooks?.afterChange).toHaveLength(1);
    await (hooks?.afterChange?.[0] as () => Promise<unknown>)();
    expect(mocks.revalidateStorefrontCache).toHaveBeenCalledTimes(1);
  });
});
