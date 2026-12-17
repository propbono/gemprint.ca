/**
 * Server-side customer-auth reads for the storefront account + checkout pages.
 *
 * Auth is Payload's own (`customers` auth collection with the HttpOnly
 * `payload-token` cookie) — this module only *reads* the authenticated user and
 * the orders they are allowed to see. It never hand-rolls a session.
 *
 * Reads degrade to `null` / `[]` when the database is unreachable, matching the
 * other storefront server reads in `src/lib/payload-data.ts`.
 */

import { cache } from "react";
import { getPayload } from "payload";
import { headers as nextHeaders } from "next/headers";
import config from "../../payload.config";
import type { Customer, Order } from "@/payload-types";

async function requestHeaders(): Promise<Headers> {
  const list = await nextHeaders();
  const headers = new Headers();
  list.forEach((value, key) => headers.set(key, value));
  return headers;
}

/** The signed-in customer, or `null` when anonymous or the DB is down. */
export const getCurrentCustomer = cache(async (): Promise<Customer | null> => {
  try {
    const payload = await getPayload({ config });
    const { user } = await payload.auth({ headers: await requestHeaders() });
    if (!user || user.collection !== "customers") return null;
    return await payload.findByID({
      collection: "customers",
      id: user.id,
      depth: 0,
      overrideAccess: true,
      disableErrors: true,
    });
  } catch {
    return null;
  }
});

function clientIdOf(customer: Customer): number | null {
  if (customer.client == null) return null;
  return typeof customer.client === "number"
    ? customer.client
    : customer.client.id;
}

function authUserOf(customer: Customer): Customer {
  return { ...customer, collection: "customers" };
}

/**
 * Orders for the customer's own client only. The scope comes from the
 * authenticated customer's `client` link (never from request input), so this
 * mirrors the `customerOrdersWhere` access boundary rather than bypassing it.
 */
export async function getMyOrders(customer: Customer): Promise<Order[]> {
  const clientId = clientIdOf(customer);
  if (clientId == null) return [];
  try {
    const payload = await getPayload({ config });
    const result = await payload.find({
      collection: "orders",
      where: { client: { equals: clientId } },
      depth: 1,
      sort: "-createdAt",
      limit: 100,
      overrideAccess: false,
      user: authUserOf(customer),
    });
    return result.docs;
  } catch {
    return [];
  }
}

/** A single order, returned only when it belongs to the customer's client. */
export async function getMyOrder(
  customer: Customer,
  orderId: number
): Promise<Order | null> {
  const clientId = clientIdOf(customer);
  if (clientId == null) return null;
  try {
    const payload = await getPayload({ config });
    const order = await payload.findByID({
      collection: "orders",
      id: orderId,
      depth: 1,
      overrideAccess: false,
      user: authUserOf(customer),
      disableErrors: true,
    });
    if (!order) return null;
    const orderClientId =
      typeof order.client === "number" ? order.client : order.client?.id;
    return orderClientId === clientId ? order : null;
  } catch {
    return null;
  }
}
