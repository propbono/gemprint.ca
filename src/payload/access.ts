import type { FieldAccessArgs, PayloadRequest, Where } from "payload";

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

export type ClientRef = number | { id: number | string } | null | undefined;

/** Normalise a relationship value (id or populated object) to its id. */
export function clientIdOf(value: ClientRef | unknown): number | string | null {
  if (typeof value === "number") return value;
  if (value && typeof value === "object" && "id" in value) {
    const id = (value as { id?: unknown }).id;
    if (typeof id === "number" || typeof id === "string") return id;
  }
  return null;
}

/**
 * Field-access guard for an order's own-client-only fields (`wavePdfUrl`): an
 * operator always reads it; a customer reads it only when the document's
 * `client` matches the customer's own `client`. Any other caller is denied,
 * so a customer can never read another client's bearer PDF link.
 */
export const isOwnClientOrderOrOperator = ({
  req,
  doc,
}: FieldAccessArgs): boolean => {
  if (req.user?.collection === "users") return true;
  if (req.user?.collection !== "customers") return false;

  const customerClientId = clientIdOf(
    (req.user as { client?: ClientRef }).client
  );
  if (customerClientId == null) return false;

  const orderClientId = clientIdOf(
    (doc as { client?: ClientRef } | undefined)?.client
  );
  return (
    orderClientId != null && String(orderClientId) === String(customerClientId)
  );
};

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
