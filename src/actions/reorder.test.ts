// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getPayload: vi.fn(),
  getCurrentCustomer: vi.fn(),
  getMyOrderByNumber: vi.fn(),
  isStorefrontEnabled: vi.fn(),
}));

vi.mock("payload", async (importOriginal) => {
  const actual = await importOriginal<typeof import("payload")>();
  return { ...actual, getPayload: mocks.getPayload };
});

vi.mock("@/lib/customer-auth", () => ({
  getCurrentCustomer: mocks.getCurrentCustomer,
  getMyOrderByNumber: mocks.getMyOrderByNumber,
}));

vi.mock("@/lib/storefront", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/storefront")>();
  return { ...actual, isStorefrontEnabled: mocks.isStorefrontEnabled };
});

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

beforeEach(() => {
  vi.clearAllMocks();
  mocks.isStorefrontEnabled.mockReturnValue(true);
  mocks.getCurrentCustomer.mockResolvedValue(CUSTOMER);
  mocks.getMyOrderByNumber.mockResolvedValue(ORDER);
  mocks.getPayload.mockResolvedValue({
    find: vi.fn(async () => ({ docs: [LIVE_PRODUCT] })),
  });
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
        },
      ],
    });
  });

  it("refuses to run when the storefront flag is off", async () => {
    mocks.isStorefrontEnabled.mockReturnValue(false);

    const result = await buildReorderLines("GEM-1530");

    expect(result.ok).toBe(false);
    expect(mocks.getCurrentCustomer).not.toHaveBeenCalled();
  });
});
