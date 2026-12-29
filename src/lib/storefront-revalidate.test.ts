import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  revalidatePath: vi.fn(),
  warn: vi.fn(),
}));

vi.mock("next/cache", () => ({
  revalidatePath: mocks.revalidatePath,
}));

vi.mock("@/lib/logger", () => ({
  logger: {
    warn: mocks.warn,
    error: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  },
}));

import { revalidateStorefrontCache } from "./storefront-revalidate";

beforeEach(() => {
  mocks.revalidatePath.mockReset();
  mocks.warn.mockReset();
});

describe("revalidateStorefrontCache", () => {
  it("invalidates only the catalogue routes (home page + /print-products layout)", async () => {
    await revalidateStorefrontCache();
    expect(mocks.revalidatePath).toHaveBeenCalledTimes(2);
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/", "page");
    expect(mocks.revalidatePath).toHaveBeenCalledWith(
      "/print-products",
      "layout"
    );
    // Not the root layout: that would also invalidate /about, /faq,
    // /contact-us and the sitemap on every catalogue edit.
    expect(mocks.revalidatePath).not.toHaveBeenCalledWith("/", "layout");
  });

  it("stays silent and resolves when there is no Next request context (CLI/seeding)", async () => {
    mocks.revalidatePath.mockImplementation(() => {
      throw new Error(
        'Invariant: static generation store missing in revalidatePath("/")'
      );
    });
    await expect(revalidateStorefrontCache()).resolves.toBeUndefined();
    expect(mocks.warn).not.toHaveBeenCalled();
  });

  it("logs unexpected failures once at warn level without throwing", async () => {
    mocks.revalidatePath.mockImplementation(() => {
      throw new Error("incremental cache unavailable");
    });
    await expect(revalidateStorefrontCache()).resolves.toBeUndefined();
    expect(mocks.warn).toHaveBeenCalledTimes(1);
    expect(mocks.warn).toHaveBeenCalledWith(
      "storefront cache revalidation failed",
      { operation: "revalidateStorefrontCache" },
      expect.any(Error)
    );
  });
});
