import { isPlausibleAddress } from "@/lib/email";
import type { Client, Order } from "@/payload-types";
import type { Payload, PayloadRequest } from "payload";

/**
 * Recipient resolution for customer order emails.
 *
 * Order -> client -> email: `client.email` when it looks deliverable, else the
 * first `client.contacts[].email`. The same fallback is used by the Wave
 * invoice customer lookup (`clientEmailAddress`, imported there so the two
 * can never drift). Invalid/absent addresses resolve to `null` — the notifier
 * records a `skipped` row instead of sending.
 */

export type ResolvedRecipient = {
  email: string;
  name: string | null;
  /** True when the client has at least one customer login (account link). */
  hasCustomerLogin: boolean;
};

function nonEmpty(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** The client's email, falling back to the first contact with one. */
export function clientEmailAddress(
  client: Pick<Client, "email" | "contacts"> | null | undefined
): string | null {
  if (!client) return null;
  const direct = nonEmpty(client.email);
  if (direct) return direct;
  for (const contact of client.contacts ?? []) {
    const candidate = nonEmpty(contact?.email);
    if (candidate) return candidate;
  }
  return null;
}

/**
 * The matching contact's name when the email came from a contact (or matched
 * one), else the client name.
 */
function recipientName(
  client: Pick<Client, "name" | "email" | "contacts">,
  email: string
): string | null {
  for (const contact of client.contacts ?? []) {
    if (nonEmpty(contact?.email)?.toLowerCase() === email.toLowerCase()) {
      const name = nonEmpty(contact?.name);
      if (name) return name;
    }
  }
  return nonEmpty(client.name);
}

function clientIdOf(order: Order): number | string | null {
  const client = order.client as Order["client"] | undefined;
  if (typeof client === "number" || typeof client === "string") return client;
  if (client && typeof client === "object" && "id" in client) {
    const id = (client as { id?: unknown }).id;
    if (typeof id === "number" || typeof id === "string") return id;
  }
  return null;
}

function populatedClient(order: Order): Client | null {
  const client = order.client as Order["client"] | undefined;
  if (client && typeof client === "object" && !Array.isArray(client)) {
    return client as Client;
  }
  return null;
}

/**
 * Resolve where an order email goes, or `null` when the order's client has no
 * plausible email address (or the client cannot be loaded).
 *
 * `req` joins the caller's Payload transaction when there is one (see the
 * transaction note in `email-log.ts`) so the reads run on the same connection.
 */
export async function resolveOrderRecipient(
  payload: Payload,
  order: Order,
  req?: Partial<PayloadRequest>
): Promise<ResolvedRecipient | null> {
  let client = populatedClient(order);
  const clientId = clientIdOf(order);
  if (!client && clientId != null) {
    client = (await payload
      .findByID({
        collection: "clients",
        id: clientId,
        depth: 0,
        overrideAccess: true,
        disableErrors: true,
        ...(req ? { req } : {}),
      })
      .catch(() => null)) as Client | null;
  }
  if (!client) return null;

  const email = clientEmailAddress(client);
  if (!email) return null;
  if (!isPlausibleAddress(email)) return null;

  let hasCustomerLogin = false;
  if (clientId != null) {
    try {
      const count = await payload.count({
        collection: "customers",
        where: { client: { equals: clientId } },
        overrideAccess: true,
        ...(req ? { req } : {}),
      });
      hasCustomerLogin = (count?.totalDocs ?? 0) > 0;
    } catch {
      hasCustomerLogin = false;
    }
  }

  return {
    email,
    name: recipientName(client, email),
    hasCustomerLogin,
  };
}
