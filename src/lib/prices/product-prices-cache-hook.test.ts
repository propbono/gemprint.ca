import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  bumpPriceRowsVersion: vi.fn(async (_productId: number) => {}),
  revalidateStorefrontCache: vi.fn(async () => {}),
}));

vi.mock("./cache", () => ({
  bumpPriceRowsVersion: mocks.bumpPriceRowsVersion,
}));

vi.mock("@/lib/storefront-revalidate", () => ({
  revalidateStorefrontCache: mocks.revalidateStorefrontCache,
}));

import { ProductPrices } from "@/collections/ProductPrices";
import { installPostCommitPriceCacheInvalidation } from "./post-commit";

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

function makeDb(events?: string[]) {
  const db = {
    commitTransaction: vi.fn(async (transactionID: string) => {
      events?.push(`commit:${transactionID}`);
    }),
    rollbackTransaction: vi.fn(async (transactionID: string) => {
      events?.push(`rollback:${transactionID}`);
    }),
  };
  installPostCommitPriceCacheInvalidation(db);
  return db;
}

const row = (product: number) => ({
  product,
  basePrice: 12,
  priceOverride: null,
  manuallyEdited: false,
});

beforeEach(() => {
  mocks.bumpPriceRowsVersion.mockReset();
  mocks.bumpPriceRowsVersion.mockImplementation(async () => {});
  mocks.revalidateStorefrontCache.mockReset();
  mocks.revalidateStorefrontCache.mockImplementation(async () => {});
});

describe("ProductPrices shared-cache invalidation", () => {
  it("bumps the product's cache version after the write transaction commits", async () => {
    const events: string[] = [];
    mocks.bumpPriceRowsVersion.mockImplementation(async (productId) => {
      events.push(`bump:${productId}`);
    });
    const db = makeDb(events);

    await afterChange()({
      doc: row(7),
      previousDoc: row(7),
      req: { user: null, transactionID: "tx-1" },
    });

    expect(mocks.bumpPriceRowsVersion).not.toHaveBeenCalled();
    expect(mocks.revalidateStorefrontCache).not.toHaveBeenCalled();

    await db.commitTransaction("tx-1");

    expect(mocks.bumpPriceRowsVersion).toHaveBeenCalledTimes(1);
    expect(mocks.bumpPriceRowsVersion).toHaveBeenCalledWith(7);
    expect(events).toEqual(["commit:tx-1", "bump:7"]);
  });

  it("bumps both products when a price row is reassigned", async () => {
    const db = makeDb();

    await afterChange()({
      doc: row(8),
      previousDoc: row(7),
      req: { user: null, transactionID: "tx-2" },
    });
    expect(mocks.bumpPriceRowsVersion).not.toHaveBeenCalled();

    await db.commitTransaction("tx-2");

    expect(
      mocks.bumpPriceRowsVersion.mock.calls.map((call) => call[0]).sort()
    ).toEqual([7, 8]);
  });

  it("bumps immediately when the write has no transaction", async () => {
    await afterChange()({
      doc: row(7),
      previousDoc: undefined,
      req: { user: null },
    });
    expect(mocks.bumpPriceRowsVersion).toHaveBeenCalledWith(7);

    await afterChange()({
      doc: row(7),
      previousDoc: row(7),
      req: { user: null },
    });
    expect(mocks.bumpPriceRowsVersion).toHaveBeenCalledTimes(2);
  });

  it("discards a pending bump when the transaction rolls back", async () => {
    const db = makeDb();

    await afterChange()({
      doc: row(7),
      previousDoc: undefined,
      req: { user: null, transactionID: "tx-3" },
    });
    await db.rollbackTransaction("tx-3");

    expect(mocks.bumpPriceRowsVersion).not.toHaveBeenCalled();
  });

  it("bumps the version on delete after commit and accepts a populated product relation", async () => {
    const db = makeDb();

    await afterDelete()({
      doc: {
        product: { id: 9 },
        priceOverride: 25,
        manuallyEdited: true,
      },
      req: {
        user: { collection: "users", role: "operator" },
        transactionID: "tx-4",
      },
    });
    expect(mocks.bumpPriceRowsVersion).not.toHaveBeenCalled();

    await db.commitTransaction("tx-4");

    expect(mocks.bumpPriceRowsVersion).toHaveBeenCalledWith(9);
  });

  it("does nothing when the row has no product", async () => {
    await afterChange()({ doc: {}, previousDoc: undefined, req: {} });
    expect(mocks.bumpPriceRowsVersion).not.toHaveBeenCalled();
  });
});
