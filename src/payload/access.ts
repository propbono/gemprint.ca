import type { PayloadRequest, Where } from "payload";

/**
 * Access-control helpers shared by the collections.
 *
 * There are two auth collections:
 * - `users` — operators who sign in to the admin panel (role: admin | operator)
 * - `customers` — print buyers who sign in to the storefront account (`/account`)
 *   and place orders at checkout (`/checkout`)
 *
 * The security boundary lives here and in the `orders` read access: an operator
 * sees every order, a customer sees only the orders of their own `clients` row.
 *
 * Each helper is shaped around `req` (not the full `AccessArgs`/`FieldAccessArgs`)
 * so it can be assigned directly to collection and field `access` properties.
 */

export type AccessReq = { req: PayloadRequest };

export const isAdminOrOperator = ({ req }: AccessReq): boolean =>
  req.user?.collection === "users";

export const isAdmin = ({ req }: AccessReq): boolean =>
  req.user?.collection === "users" &&
  (req.user as { role?: string }).role === "admin";

export const isCustomer = ({ req }: AccessReq): boolean =>
  req.user?.collection === "customers";

/**
 * The query that scopes a customer to their own company's orders.
 * Returns `false` (deny) for anyone who is not a customer with a linked client.
 */
export const customerOrdersWhere = ({ req }: AccessReq): Where | false => {
  const user = req.user;
  if (user?.collection === "customers") {
    const client = (user as { client?: number | string | null }).client;
    if (client) {
      return { client: { equals: client } };
    }
  }
  return false;
};
