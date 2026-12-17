import { describe, expect, it } from "vitest";
import type { PayloadRequest } from "payload";
import { customerOrdersWhere, isAdminOrOperator, isCustomer } from "./access";

function reqWithUser(user: PayloadRequest["user"]): { req: PayloadRequest } {
  return { req: { user } as PayloadRequest };
}

describe("isAdminOrOperator", () => {
  it("is true only for the users collection", () => {
    expect(
      isAdminOrOperator(reqWithUser({ collection: "users", id: 1 } as never))
    ).toBe(true);
    expect(
      isAdminOrOperator(
        reqWithUser({ collection: "customers", id: 2 } as never)
      )
    ).toBe(false);
    expect(isAdminOrOperator({ req: { user: null } as PayloadRequest })).toBe(
      false
    );
  });
});

describe("isCustomer", () => {
  it("is true only for the customers collection", () => {
    expect(
      isCustomer(reqWithUser({ collection: "customers", id: 1 } as never))
    ).toBe(true);
    expect(
      isCustomer(reqWithUser({ collection: "users", id: 1 } as never))
    ).toBe(false);
  });
});

describe("customerOrdersWhere", () => {
  it("scopes customer A to their own client only", () => {
    const where = customerOrdersWhere(
      reqWithUser({ collection: "customers", id: 10, client: 1 } as never)
    );
    expect(where).toEqual({ client: { equals: 1 } });
  });

  it("scopes customer B to a different client", () => {
    const where = customerOrdersWhere(
      reqWithUser({ collection: "customers", id: 20, client: 2 } as never)
    );
    expect(where).toEqual({ client: { equals: 2 } });
  });

  it("never lets customer A read customer B's orders", () => {
    const customerA = customerOrdersWhere(
      reqWithUser({ collection: "customers", id: 10, client: 1 } as never)
    );
    const customerB = customerOrdersWhere(
      reqWithUser({ collection: "customers", id: 20, client: 2 } as never)
    );
    expect(customerA).not.toEqual(customerB);
  });

  it("denies a customer without a linked client", () => {
    expect(
      customerOrdersWhere(
        reqWithUser({ collection: "customers", id: 30, client: null } as never)
      )
    ).toBe(false);
  });

  it("denies non-customers entirely", () => {
    expect(
      customerOrdersWhere(reqWithUser({ collection: "users", id: 1 } as never))
    ).toBe(false);
    expect(customerOrdersWhere({ req: { user: null } as PayloadRequest })).toBe(
      false
    );
  });
});
