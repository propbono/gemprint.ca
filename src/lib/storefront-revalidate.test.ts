import { describe, expect, it, vi } from "vitest";
import { revalidateStorefrontCache } from "./storefront-revalidate";

describe("revalidateStorefrontCache", () => {
  it("never throws outside a Next request (CLI/seeding)", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(revalidateStorefrontCache()).resolves.toBeUndefined();
    errorSpy.mockRestore();
  });
});
