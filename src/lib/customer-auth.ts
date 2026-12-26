/**
 * Server-side customer-auth reads for the storefront account + checkout pages.
 *
 * Auth is Payload's own (`customers` auth collection) — the storefront session
 * lives in the dedicated HttpOnly `gemprint-customer-token` cookie (see
 * `src/lib/customer-session.ts`) so it never collides with `/admin`'s
 * `payload-token`. This module only *reads* the authenticated user and the
 * orders they are allowed to see. It never hand-rolls a session.
 *
 * Reads degrade to `null` / `[]` when the database is unreachable, matching the
 * other storefront server reads in `src/lib/payload-data.ts`.
 */

import type { Address, Customer, Order } from "@/payload-types";
import { cookies as nextCookies } from "next/headers";
import { getPayload } from "payload";
import { cache } from "react";
import config from "../../payload.config";
import { CUSTOMER_AUTH_COOKIE_NAME } from "./customer-session";

/**
 * The signed-in customer, or `null` when anonymous or the DB is down.
 *
 * The Payload token is read straight from the HttpOnly cookie and passed as a
 * `JWT` Authorization header. Using the cookie extraction strategy would route
 * through Payload's `Origin`-vs-`csrf` allowlist check, which rejects the
 * cookie on preview/deploy origins whose `Origin` differs from
 * `PAYLOAD_SERVER_URL` — the observable symptom is "Please sign in" on a POST
 * (server action) even though the page rendered signed-in.
 */
export const getCurrentCustomer = cache(async (): Promise<Customer | null> => {
  try {
    const payload = await getPayload({ config });
    const cookieStore = await nextCookies();
    const token = cookieStore.get(CUSTOMER_AUTH_COOKIE_NAME)?.value;
    if (!token) return null;
    const { user } = await payload.auth({
      headers: new Headers({ Authorization: `JWT ${token}` }),
    });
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

export type SavedAddresses = {
  shipping: Address | null;
  billing: Address | null;
};

/**
 * The customer's most recent saved shipping and billing addresses (for their
 * client), used to pre-fill checkout after the first order.
 */
export async function getSavedAddresses(
  customer: Customer
): Promise<SavedAddresses> {
  const clientId = clientIdOf(customer);
  if (clientId == null) return { shipping: null, billing: null };
  try {
    const payload = await getPayload({ config });
    const [shipping, billing] = await Promise.all([
      payload.find({
        collection: "addresses",
        where: { client: { equals: clientId }, label: { equals: "shipping" } },
        sort: "-createdAt",
        limit: 1,
        depth: 0,
        overrideAccess: true,
      }),
      payload.find({
        collection: "addresses",
        where: { client: { equals: clientId }, label: { equals: "billing" } },
        sort: "-createdAt",
        limit: 1,
        depth: 0,
        overrideAccess: true,
      }),
    ]);
    return {
      shipping: shipping.docs[0] ?? null,
      billing: billing.docs[0] ?? null,
    };
  } catch {
    return { shipping: null, billing: null };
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

/**
 * A single order by `orderNumber` (e.g. "GEM-1530"), returned only when it
 * belongs to the customer's client. Used by the account order detail page and
 * "Order again" action (which own this lookup), and by the confirmation page
 * when a payment rail (Stripe, PayPal or Interac) redirects back with
 * `?order=<orderNumber>`.
 */
export async function getMyOrderByNumber(
  customer: Customer,
  orderNumber: string
): Promise<Order | null> {
  const clientId = clientIdOf(customer);
  if (clientId == null) return null;
  try {
    const payload = await getPayload({ config });
    const result = await payload.find({
      collection: "orders",
      where: { orderNumber: { equals: orderNumber } },
      depth: 1,
      limit: 1,
      overrideAccess: false,
      user: authUserOf(customer),
    });
    const order = result.docs[0];
    if (!order) return null;
    const orderClientId =
      typeof order.client === "number" ? order.client : order.client?.id;
    return orderClientId === clientId ? order : null;
  } catch {
    return null;
  }
}
