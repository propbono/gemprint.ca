// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  bumpPriceRowsVersion: vi.fn(async (_productId: number) => {}),
}));

vi.mock("./cache", () => ({
  bumpPriceRowsVersion: mocks.bumpPriceRowsVersion,
  sharedPriceRowsCache: {},
}));

import { bumpPriceRowsVersionAfterCommit } from "./post-commit";

beforeEach(() => {
  mocks.bumpPriceRowsVersion.mockReset();
  mocks.bumpPriceRowsVersion.mockImplementation(async () => {});
});

describe("Payload config price-cache invalidation wiring", () => {
  it("publishes a queued bump when the configured runtime db adapter commits", async () => {
    const configPromise = (await import("../../../payload.config")).default;
    const config = await configPromise;
    const runtime = config.db.init({ payload: {} as never });

    await bumpPriceRowsVersionAfterCommit([42], "tx-config-runtime");
    expect(mocks.bumpPriceRowsVersion).not.toHaveBeenCalled();

    await runtime.commitTransaction("tx-config-runtime");

    expect(mocks.bumpPriceRowsVersion).toHaveBeenCalledTimes(1);
    expect(mocks.bumpPriceRowsVersion).toHaveBeenCalledWith(42);
  });
});
