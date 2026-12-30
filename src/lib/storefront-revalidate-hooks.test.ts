import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  revalidateStorefrontCache: vi.fn(async () => {}),
}));

vi.mock("@/lib/storefront-revalidate", () => ({
  revalidateStorefrontCache: mocks.revalidateStorefrontCache,
}));

import { ProductCategories } from "@/collections/ProductCategories";
import { ProductPrices } from "@/collections/ProductPrices";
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

  it("ProductPrices invalidates on operator override edits and deletes", async () => {
    const hooks = ProductPrices.hooks;
    expect(hooks?.afterChange).toHaveLength(1);
    expect(hooks?.afterDelete).toHaveLength(1);
    const afterChange = hooks?.afterChange?.[0] as (args: {
      doc?: unknown;
      previousDoc?: unknown;
      req?: unknown;
    }) => Promise<unknown>;
    const afterDelete = hooks?.afterDelete?.[0] as (args: {
      doc?: unknown;
      req?: unknown;
    }) => Promise<unknown>;

    await afterChange({
      doc: { priceOverride: 25, manuallyEdited: true },
      previousDoc: { priceOverride: null, manuallyEdited: false },
      req: { user: { collection: "users", role: "operator" } },
    });
    await afterDelete({
      doc: { priceOverride: 25, manuallyEdited: true },
      req: { user: { collection: "users", role: "operator" } },
    });
    expect(mocks.revalidateStorefrontCache).toHaveBeenCalledTimes(2);
  });

  it("ProductPrices does not invalidate on quote write-through inserts or refreshes", async () => {
    const hooks = ProductPrices.hooks;
    const afterChange = hooks?.afterChange?.[0] as (args: {
      doc?: unknown;
      previousDoc?: unknown;
      req?: unknown;
    }) => Promise<unknown>;

    await afterChange({
      doc: {
        basePrice: 12,
        priceOverride: null,
        manuallyEdited: false,
        fetchedAt: "2026-01-10T00:00:00.000Z",
      },
      previousDoc: undefined,
      req: { user: null },
    });
    await afterChange({
      doc: {
        basePrice: 14,
        priceOverride: null,
        manuallyEdited: false,
        fetchedAt: "2026-01-11T00:00:00.000Z",
      },
      previousDoc: {
        basePrice: 12,
        priceOverride: null,
        manuallyEdited: false,
        fetchedAt: "2026-01-10T00:00:00.000Z",
      },
      req: { user: null },
    });
    await afterChange({
      doc: {
        basePrice: 14,
        priceOverride: 30,
        manuallyEdited: true,
        fetchedAt: "2026-01-11T00:00:00.000Z",
      },
      previousDoc: {
        basePrice: 14,
        priceOverride: 30,
        manuallyEdited: true,
        fetchedAt: "2026-01-10T00:00:00.000Z",
      },
      req: { user: null },
    });
    expect(mocks.revalidateStorefrontCache).not.toHaveBeenCalled();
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
