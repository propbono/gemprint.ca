import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  revalidatePath: vi.fn(),
}));

vi.mock("next/cache", () => ({
  revalidatePath: mocks.revalidatePath,
}));

import { revalidateStorefrontCache } from "./storefront-revalidate";

beforeEach(() => {
  mocks.revalidatePath.mockClear();
});

describe("revalidateStorefrontCache", () => {
  it("revalidates the root layout (every cached storefront route)", async () => {
    await revalidateStorefrontCache();
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/", "layout");
  });

  it("never throws when revalidation is unavailable (CLI/seeding)", async () => {
    mocks.revalidatePath.mockImplementation(() => {
      throw new Error("static generation store missing");
    });
    await expect(revalidateStorefrontCache()).resolves.toBeUndefined();
  });
});
