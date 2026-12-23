import type { FieldAccessArgs, PayloadRequest } from "payload";
import { describe, expect, it } from "vitest";
import {
  clientIdOf,
  customerOrdersWhere,
  isAdminOrOperator,
  isCustomer,
  isOwnClientOrderOrOperator,
} from "./access";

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

describe("clientIdOf", () => {
  it("returns the id from a number, object, or null", () => {
    expect(clientIdOf(7)).toBe(7);
    expect(clientIdOf({ id: 9 })).toBe(9);
    expect(clientIdOf({ id: "abc" })).toBe("abc");
    expect(clientIdOf(null)).toBeNull();
    expect(clientIdOf(undefined)).toBeNull();
    expect(clientIdOf({})).toBeNull();
  });
});

describe("isOwnClientOrderOrOperator", () => {
  const fieldArgs = (
    user: PayloadRequest["user"],
    doc: unknown
  ): FieldAccessArgs =>
    ({ req: { user } as PayloadRequest, doc }) as FieldAccessArgs;

  it("allows any operator", () => {
    expect(
      isOwnClientOrderOrOperator(
        fieldArgs({ collection: "users", id: 1 } as never, {
          client: 5,
        })
      )
    ).toBe(true);
  });

  it("allows the customer whose client owns the order", () => {
    expect(
      isOwnClientOrderOrOperator(
        fieldArgs({ collection: "customers", id: 2, client: 5 } as never, {
          client: 5,
        })
      )
    ).toBe(true);
    expect(
      isOwnClientOrderOrOperator(
        fieldArgs(
          { collection: "customers", id: 2, client: { id: 5 } } as never,
          {
            client: { id: 5 },
          }
        )
      )
    ).toBe(true);
  });

  it("never lets a customer read another client's order", () => {
    expect(
      isOwnClientOrderOrOperator(
        fieldArgs({ collection: "customers", id: 2, client: 5 } as never, {
          client: 6,
        })
      )
    ).toBe(false);
  });

  it("denies a customer without a client and anonymous callers", () => {
    expect(
      isOwnClientOrderOrOperator(
        fieldArgs({ collection: "customers", id: 2, client: null } as never, {
          client: 5,
        })
      )
    ).toBe(false);
    expect(isOwnClientOrderOrOperator(fieldArgs(null, { client: 5 }))).toBe(
      false
    );
  });
});
