import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildOrderCatalogue } from "./order-catalogue";
import { orderCatalogueEndpoints } from "./order-catalogue-endpoints";

const CATEGORIES = [
  { id: 1, name: "Business Cards", slug: "business-cards", designFee: 25 },
  { id: 2, name: "Flyers", slug: "flyers", designFee: null },
];

const PRODUCTS = [
  {
    id: 10,
    name: "Gloss Business Cards",
    slug: "gloss-business-cards",
    category: 1,
    active: true,
    markup: null,
    minQuantity: 100,
    maxQuantity: 500,
    basePrice: 50,
    optionGroups: [
      {
        group: "size",
        label: "Size",
        values: [{ optionId: 100, value: "3.5 x 2" }],
      },
      {
        group: "qty",
        label: "Quantity",
        values: [
          { optionId: 300, value: "100" },
          { optionId: 301, value: "250" },
        ],
      },
    ],
  },
  {
    id: 11,
    name: "Matte Business Cards",
    slug: "matte-business-cards",
    category: { id: 1 },
    active: true,
    markup: 2,
    minQuantity: 50,
    maxQuantity: 50,
    basePrice: 10,
    optionGroups: [],
  },
  {
    id: 12,
    name: "Retired Product",
    slug: "retired",
    category: 1,
    active: false,
    optionGroups: [],
  },
];

const PRICE_ROWS = [
  {
    id: 1,
    product: 10,
    optionIds: [100, 300],
    key: "100-300",
    basePrice: 50,
    priceOverride: null,
  },
  {
    id: 2,
    product: { id: 11 },
    optionIds: null,
    key: "400",
    basePrice: 10,
    priceOverride: 24,
  },
];

const PRINT_FILES = [
  { id: 101, displayName: "logo.pdf" },
  { id: 102, displayName: null },
];

function makePayload() {
  const find = vi.fn(async (args: { collection: string }) => {
    switch (args.collection) {
      case "product-categories":
        return { docs: CATEGORIES };
      case "products":
        return { docs: PRODUCTS };
      case "product-prices":
        return { docs: PRICE_ROWS };
      case "print-files":
        return { docs: PRINT_FILES };
      default:
        throw new Error(`unexpected collection ${args.collection}`);
    }
  });
  const findGlobal = vi.fn(async () => ({ defaultMarkup: 2 }));
  return { find, findGlobal };
}

describe("buildOrderCatalogue", () => {
  it("builds the compact snapshot in a handful of queries (no N+1)", async () => {
    const payload = makePayload();
    const snapshot = await buildOrderCatalogue(payload as never);

    // categories + active products + print files + price rows + pricing
    // global = 4 collection queries + 1 global query
    expect(payload.find).toHaveBeenCalledTimes(4);
    expect(payload.findGlobal).toHaveBeenCalledTimes(1);

    expect(snapshot.categories).toEqual([
      { id: 1, name: "Business Cards", slug: "business-cards", designFee: 25 },
      { id: 2, name: "Flyers", slug: "flyers", designFee: null },
    ]);

    // inactive products are excluded; category relationship may be id or object
    expect(snapshot.products.map((product) => product.id)).toEqual([10, 11]);
    expect(snapshot.products[0]).toMatchObject({
      id: 10,
      name: "Gloss Business Cards",
      slug: "gloss-business-cards",
      categoryId: 1,
      markup: null,
      minQuantity: 100,
      maxQuantity: 500,
      optionGroups: [
        {
          group: "size",
          label: "Size",
          values: [{ optionId: 100, value: "3.5 x 2" }],
        },
        {
          group: "qty",
          label: "Quantity",
          values: [
            { optionId: 300, value: "100" },
            { optionId: 301, value: "250" },
          ],
        },
      ],
    });
    expect(snapshot.products[1].categoryId).toBe(1);

    // price rows grouped by product, optionIds derived from the key fallback
    expect(snapshot.prices["10"]).toEqual([
      {
        optionIds: [100, 300],
        basePrice: 50,
        markupOverride: null,
        priceOverride: null,
      },
    ]);
    expect(snapshot.prices["11"]).toEqual([
      {
        optionIds: [400],
        basePrice: 10,
        markupOverride: null,
        priceOverride: 24,
      },
    ]);
    expect(snapshot.defaultMarkup).toBe(2);
    expect(snapshot.printFiles).toEqual([
      { id: 101, displayName: "logo.pdf" },
      { id: 102, displayName: "print file #102" },
    ]);
  });

  it("falls back to DEFAULT_MARKUP when the pricing global is unreachable", async () => {
    const payload = makePayload();
    payload.findGlobal.mockRejectedValueOnce(new Error("db down"));
    const snapshot = await buildOrderCatalogue(payload as never);
    expect(snapshot.defaultMarkup).toBe(1.6);
  });
});

type HandlerReq = Parameters<
  (typeof orderCatalogueEndpoints)[number]["handler"]
>[0];

function makeReq(user: { collection: string; role?: string } | null) {
  const payload = makePayload();
  return {
    user,
    payload,
  } as unknown as HandlerReq;
}

function catalogueEndpoint() {
  const found = orderCatalogueEndpoints.find(
    (candidate) => candidate.path === "/order-catalogue"
  );
  if (!found) throw new Error("missing /order-catalogue endpoint");
  return found;
}

describe("GET /api/orders/order-catalogue", () => {
  const endpoint = catalogueEndpoint();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("is registered as an operator-guarded GET endpoint", () => {
    expect(endpoint.method).toBe("get");
  });

  it("rejects anonymous and customer callers with 401", async () => {
    const anonymous = await endpoint.handler(makeReq(null));
    expect(anonymous.status).toBe(401);

    const customer = await endpoint.handler(
      makeReq({ collection: "customers" })
    );
    expect(customer.status).toBe(401);
  });

  it("returns the snapshot for an operator", async () => {
    const response = await endpoint.handler(
      makeReq({ collection: "users", role: "operator" })
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = (await response.json()) as {
      categories: unknown[];
      products: unknown[];
      prices: Record<string, unknown[]>;
      defaultMarkup: number;
      printFiles: unknown[];
    };
    expect(body.categories).toHaveLength(2);
    expect(body.products).toHaveLength(2);
    expect(body.prices["10"]).toHaveLength(1);
    expect(body.defaultMarkup).toBe(2);
    expect(body.printFiles).toHaveLength(2);
  });
});
