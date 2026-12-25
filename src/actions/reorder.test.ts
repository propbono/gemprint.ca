// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getPayload: vi.fn(),
  getCurrentCustomer: vi.fn(),
  getMyOrderByNumber: vi.fn(),
}));

vi.mock("payload", async (importOriginal) => {
  const actual = await importOriginal<typeof import("payload")>();
  return { ...actual, getPayload: mocks.getPayload };
});

vi.mock("@/lib/customer-auth", () => ({
  getCurrentCustomer: mocks.getCurrentCustomer,
  getMyOrderByNumber: mocks.getMyOrderByNumber,
}));

import { buildReorderLines } from "./reorder";

const CUSTOMER = { id: 10, client: 42 };

const ORDER = {
  id: 500,
  orderNumber: "GEM-1530",
  items: [
    {
      product: 1,
      quantity: 250,
      options: { optionIds: [4], labels: ["3.5 x 2"] },
      designFee: 25,
    },
  ],
};

const LIVE_PRODUCT = {
  id: 1,
  name: "Business Cards",
  slug: "business-cards-14pt-aq",
  sinaLiteProductId: "2",
  paperFinish: "14pt + AQ",
  image: null,
  shippingSurcharge: 0,
  minQuantity: 250,
  maxQuantity: 500,
  markup: null,
  active: true,
  optionGroups: [
    {
      group: "size",
      label: "Size",
      values: [{ optionId: 4, value: "3.5 x 2" }],
    },
    {
      group: "qty",
      values: [
        { optionId: 9, value: "250" },
        { optionId: 12, value: "500" },
      ],
    },
  ],
  category: { id: 3, slug: "business-cards" },
};

const PRINT_FILE = {
  id: 42,
  displayName: "cards.pdf",
  filename: "print-files/private-storage-key.pdf",
};

function makePayload(
  printFiles: Array<{ id: number; displayName: string | null }> = []
) {
  const find = vi.fn(async (args: { collection: string }) => {
    if (args.collection === "products") return { docs: [LIVE_PRODUCT] };
    if (args.collection === "print-files") return { docs: printFiles };
    return { docs: [] };
  });
  return { find };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getCurrentCustomer.mockResolvedValue(CUSTOMER);
  mocks.getMyOrderByNumber.mockResolvedValue(ORDER);
  mocks.getPayload.mockResolvedValue(makePayload());
});

describe("buildReorderLines server action", () => {
  it("returns 'Order not found' for another customer's / unknown order without reading products", async () => {
    mocks.getMyOrderByNumber.mockResolvedValue(null);
    const find = vi.fn();
    mocks.getPayload.mockResolvedValue({ find });

    const result = await buildReorderLines("GEM-9999");

    expect(result).toEqual({ ok: false, error: "Order not found." });
    expect(mocks.getMyOrderByNumber).toHaveBeenCalledWith(CUSTOMER, "GEM-9999");
    expect(find).not.toHaveBeenCalled();
  });

  it("rejects signed-out callers without looking up the order", async () => {
    mocks.getCurrentCustomer.mockResolvedValue(null);

    const result = await buildReorderLines("GEM-1530");

    expect(result).toEqual({ ok: false, error: "Sign in to order again." });
    expect(mocks.getMyOrderByNumber).not.toHaveBeenCalled();
  });

  it("reads active live products for the owned order and builds templates", async () => {
    const find = vi.fn(async () => ({ docs: [LIVE_PRODUCT] }));
    mocks.getPayload.mockResolvedValue({ find });

    const result = await buildReorderLines("GEM-1530");

    expect(find).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: "products",
        where: { id: { in: [1] }, active: { equals: true } },
        overrideAccess: true,
      })
    );
    expect(result).toMatchObject({
      ok: true,
      skipped: 0,
      lines: [
        {
          productId: 1,
          productName: "Business Cards",
          productHref: "/print-products/business-cards/business-cards-14pt-aq",
          variantId: "2",
          optionIds: [4],
          quantity: 250,
          designService: true,
          designFee: 25,
          printFileId: null,
          printFileName: null,
        },
      ],
    });
  });

  it("carries prior artwork id and display name without exposing the storage key", async () => {
    mocks.getMyOrderByNumber.mockResolvedValue({
      ...ORDER,
      items: [{ ...ORDER.items[0], printFile: PRINT_FILE }],
    });
    const { find } = makePayload([PRINT_FILE]);
    mocks.getPayload.mockResolvedValue({ find });

    const result = await buildReorderLines("GEM-1530");

    expect(find).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: "print-files",
        overrideAccess: true,
        where: { id: { in: [42] } },
      })
    );
    expect(result).toMatchObject({
      ok: true,
      lines: [{ printFileId: 42, printFileName: "cards.pdf" }],
    });
    expect(JSON.stringify(result)).not.toContain("private-storage-key");
  });

  it("does not crash when the prior print-file record is missing/deleted", async () => {
    mocks.getMyOrderByNumber.mockResolvedValue({
      ...ORDER,
      items: [{ ...ORDER.items[0], printFile: null }],
    });
    mocks.getPayload.mockResolvedValue(makePayload());

    const result = await buildReorderLines("GEM-1530");

    expect(result).toMatchObject({
      ok: true,
      lines: [{ printFileId: null, printFileName: null }],
    });
  });

  it("resolves a bare print-file relationship id via an overrideAccess read", async () => {
    mocks.getMyOrderByNumber.mockResolvedValue({
      ...ORDER,
      items: [{ ...ORDER.items[0], printFile: 42 }],
    });
    const { find } = makePayload([PRINT_FILE]);
    mocks.getPayload.mockResolvedValue({ find });

    const result = await buildReorderLines("GEM-1530");

    expect(find).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: "print-files",
        overrideAccess: true,
        where: { id: { in: [42] } },
      })
    );
    expect(result).toMatchObject({
      ok: true,
      lines: [{ printFileId: 42, printFileName: "cards.pdf" }],
    });
  });

  it("leaves artwork null when a bare print-file id no longer exists", async () => {
    mocks.getMyOrderByNumber.mockResolvedValue({
      ...ORDER,
      items: [{ ...ORDER.items[0], printFile: 42 }],
    });
    mocks.getPayload.mockResolvedValue(makePayload());

    const result = await buildReorderLines("GEM-1530");

    expect(result).toMatchObject({
      ok: true,
      lines: [{ printFileId: null, printFileName: null }],
    });
  });
});
