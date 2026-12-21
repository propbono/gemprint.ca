// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("payload", () => ({
  getPayload: vi.fn(),
}));

vi.mock("./product-seed.mjs", () => ({
  runProductSeed: vi.fn(),
}));

import { getPayload } from "payload";
import { script } from "./bootstrap-seed.mjs";
import { runProductSeed } from "./product-seed.mjs";

const getPayloadMock = vi.mocked(getPayload);
const runProductSeedMock = vi.mocked(runProductSeed);

afterEach(() => {
  vi.restoreAllMocks();
});

describe("bootstrap-seed script", () => {
  it("exits non-zero when the seed fails", async () => {
    const destroy = vi.fn();
    getPayloadMock.mockResolvedValue({ destroy } as never);
    runProductSeedMock.mockRejectedValue(new Error("missing SKU"));
    const exit = vi
      .spyOn(process, "exit")
      .mockImplementation((() => {}) as never);
    const errorLog = vi
      .spyOn(process.stderr, "write")
      .mockImplementation(() => true);

    await script({} as never);

    expect(destroy).toHaveBeenCalledTimes(1);
    expect(errorLog).toHaveBeenCalledWith(
      expect.stringContaining("Bootstrap seed failed")
    );
    expect(exit).toHaveBeenCalledWith(1);
  });

  it("does not exit when the seed succeeds", async () => {
    const destroy = vi.fn();
    getPayloadMock.mockResolvedValue({ destroy } as never);
    runProductSeedMock.mockResolvedValue({
      skipped: false,
      productsCreated: 13,
      productsSkipped: 0,
      categoriesCreated: 7,
      categoriesSkipped: 0,
    } as never);
    const exit = vi
      .spyOn(process, "exit")
      .mockImplementation((() => {}) as never);

    await script({} as never);

    expect(destroy).toHaveBeenCalledTimes(1);
    expect(exit).not.toHaveBeenCalled();
  });

  it("logs a skip message when the catalogue is already populated", async () => {
    const destroy = vi.fn();
    getPayloadMock.mockResolvedValue({ destroy } as never);
    runProductSeedMock.mockResolvedValue({
      skipped: true,
      productsCreated: 0,
      productsSkipped: 13,
      categoriesCreated: 0,
      categoriesSkipped: 7,
    } as never);
    const exit = vi
      .spyOn(process, "exit")
      .mockImplementation((() => {}) as never);
    const out = vi
      .spyOn(process.stdout, "write")
      .mockImplementation(() => true);

    await script({} as never);

    expect(destroy).toHaveBeenCalledTimes(1);
    expect(out).toHaveBeenCalledWith(
      expect.stringContaining("catalogue already has products")
    );
    expect(exit).not.toHaveBeenCalled();
  });
});
