/**
 * Focused tests for the storefront customer-auth read helpers.
 *
 * These lock down the two checkout follow-ups that are not observable through
 * the order action alone:
 *   1. `getCurrentCustomer` must authenticate with the HttpOnly
 *      `gemprint-customer-token` cookie via a `JWT` Authorization header (never
 *      Payload's cookie extraction, which fails on preview/deploy origins), and
 *      must ignore the admin `payload-token` cookie.
 *   2. `getSavedAddresses` must return the most recent saved shipping and
 *      billing addresses so checkout can pre-fill them after the first order.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getPayload: vi.fn(),
  getCookie: vi.fn(),
}));

vi.mock("payload", async (importOriginal) => {
  const actual = await importOriginal<typeof import("payload")>();
  return { ...actual, getPayload: mocks.getPayload };
});

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({ get: mocks.getCookie })),
}));

// `getCurrentCustomer` is wrapped in React's `cache` (per-request memoization).
// Outside a React server runtime there is no request boundary, so make `cache`
// a pass-through to avoid leaking state between tests in this file.
vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return { ...actual, cache: (fn: (...args: never[]) => unknown) => fn };
});

import {
  getCurrentCustomer,
  getMyOrderByNumber,
  getSavedAddresses,
} from "./customer-auth";

const CUSTOMER = { id: 10, collection: "customers", client: 42 };

beforeEach(() => {
  vi.clearAllMocks();
});

describe("getCurrentCustomer (JWT header auth)", () => {
  it("passes the gemprint-customer-token cookie as a JWT Authorization header", async () => {
    const auth = vi.fn(async (_input: { headers: Headers }) => ({
      user: CUSTOMER,
    }));
    const findByID = vi.fn(async () => CUSTOMER);
    mocks.getPayload.mockResolvedValue({
      config: { cookiePrefix: "payload" },
      auth,
      findByID,
    });
    mocks.getCookie.mockImplementation((name: string) =>
      name === "gemprint-customer-token" ? { value: "jwt-value" } : undefined
    );

    await getCurrentCustomer();

    expect(mocks.getCookie).toHaveBeenCalledWith("gemprint-customer-token");
    expect(mocks.getCookie).not.toHaveBeenCalledWith("payload-token");
    expect(auth).toHaveBeenCalledTimes(1);
    const headers = auth.mock.calls[0][0].headers;
    expect(headers.get("Authorization")).toBe("JWT jwt-value");
  });

  it("ignores the admin payload-token cookie", async () => {
    const auth = vi.fn();
    mocks.getPayload.mockResolvedValue({
      config: { cookiePrefix: "payload" },
      auth,
      findByID: vi.fn(),
    });
    mocks.getCookie.mockImplementation((name: string) =>
      name === "payload-token" ? { value: "admin-jwt" } : undefined
    );

    await expect(getCurrentCustomer()).resolves.toBeNull();
    expect(auth).not.toHaveBeenCalled();
  });

  it("returns null when there is no gemprint-customer-token cookie", async () => {
    const auth = vi.fn();
    mocks.getPayload.mockResolvedValue({
      config: { cookiePrefix: "payload" },
      auth,
      findByID: vi.fn(),
    });
    mocks.getCookie.mockReturnValue(undefined);

    await expect(getCurrentCustomer()).resolves.toBeNull();
    expect(auth).not.toHaveBeenCalled();
  });

  it("returns null when the authenticated user is not a customer", async () => {
    mocks.getPayload.mockResolvedValue({
      config: { cookiePrefix: "payload" },
      auth: vi.fn(async () => ({
        user: { id: 1, collection: "users" },
      })),
      findByID: vi.fn(),
    });
    mocks.getCookie.mockReturnValue({ value: "jwt-value" });

    await expect(getCurrentCustomer()).resolves.toBeNull();
  });

  it("returns the customer row looked up from the authenticated id", async () => {
    mocks.getPayload.mockResolvedValue({
      config: { cookiePrefix: "payload" },
      auth: vi.fn(async () => ({ user: CUSTOMER })),
      findByID: vi.fn(async ({ id }: { id: number }) => ({
        ...CUSTOMER,
        id,
        email: "jane@example.com",
      })),
    });
    mocks.getCookie.mockReturnValue({ value: "jwt-value" });

    const customer = await getCurrentCustomer();

    expect(customer).toMatchObject({ id: 10, email: "jane@example.com" });
  });
});

describe("getSavedAddresses", () => {
  const shippingAddress = {
    id: 1,
    label: "shipping",
    recipient: "Jane Doe",
    line1: "315 Lambertlodge Ave",
    city: "Toronto",
    province: "ON",
    postalCode: "M6G 3Y9",
    country: "Canada",
  };
  const billingAddress = {
    id: 2,
    label: "billing",
    recipient: "Jane Doe",
    line1: "1 Yonge St",
    city: "Toronto",
    province: "ON",
    postalCode: "M5E 1W7",
    country: "Canada",
  };

  it("returns the most recent shipping and billing rows for the client", async () => {
    const find = vi.fn(
      async ({ where }: { where: { label: { equals: string } } }) => {
        const label = where.label.equals;
        return {
          docs:
            label === "shipping"
              ? [
                  shippingAddress,
                  { ...shippingAddress, id: 99, createdAt: "older" },
                ]
              : [billingAddress],
        };
      }
    );
    mocks.getPayload.mockResolvedValue({ find });

    const result = await getSavedAddresses({
      id: 10,
      client: 42,
    } as never);

    expect(result.shipping?.id).toBe(1);
    expect(result.billing?.id).toBe(2);
    expect(find).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: "addresses",
        where: { client: { equals: 42 }, label: { equals: "shipping" } },
      })
    );
    expect(find).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: "addresses",
        where: { client: { equals: 42 }, label: { equals: "billing" } },
      })
    );
  });

  it("returns nulls when the customer has no linked client", async () => {
    const find = vi.fn();
    mocks.getPayload.mockResolvedValue({ find });

    await expect(
      getSavedAddresses({ id: 10, client: null } as never)
    ).resolves.toEqual({ shipping: null, billing: null });
    expect(find).not.toHaveBeenCalled();
  });
});

describe("getMyOrderByNumber", () => {
  const order = {
    id: 500,
    orderNumber: "GEM-1530",
    client: 42,
  };

  it("scopes the lookup to the authenticated customer and returns their own order", async () => {
    const find = vi.fn(async () => ({ docs: [order] }));
    mocks.getPayload.mockResolvedValue({ find });

    const result = await getMyOrderByNumber(
      { id: 10, collection: "customers", client: 42 } as never,
      "GEM-1530"
    );

    expect(result).toEqual(order);
    expect(find).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: "orders",
        where: { orderNumber: { equals: "GEM-1530" } },
        overrideAccess: false,
        user: expect.objectContaining({
          id: 10,
          client: 42,
          collection: "customers",
        }),
      })
    );
  });

  it("returns null when the matched order belongs to another client", async () => {
    mocks.getPayload.mockResolvedValue({
      find: vi.fn(async () => ({ docs: [{ ...order, client: 99 }] })),
    });

    await expect(
      getMyOrderByNumber(
        { id: 10, collection: "customers", client: 42 } as never,
        "GEM-9999"
      )
    ).resolves.toBeNull();
  });

  it("returns null without querying when the customer has no linked client", async () => {
    const find = vi.fn();
    mocks.getPayload.mockResolvedValue({ find });

    await expect(
      getMyOrderByNumber(
        { id: 10, collection: "customers", client: null } as never,
        "GEM-1530"
      )
    ).resolves.toBeNull();
    expect(find).not.toHaveBeenCalled();
  });
});
