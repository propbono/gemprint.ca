"use server";

import { getPayload } from "payload";
import { z } from "zod";
import config from "../../payload.config";
import type { Client } from "@/payload-types";

const signupSchema = z.object({
  name: z.string().trim().min(1).max(200),
  company: z.string().trim().max(200).optional().default(""),
  email: z.string().trim().email().max(200),
  phone: z.string().trim().max(40).optional().default(""),
  password: z.string().min(8).max(200),
});

export type SignupResult =
  | { ok: true; customerId: number }
  | { ok: false; error: string };

/**
 * Customer self-signup. `customers.create` is operator-only by design, so this
 * action uses the local API with `overrideAccess: true` to create the account
 * and link its `client` (the scoping key for reading orders). It never sets a
 * session — the client then logs in through Payload's own `/api/customers/login`.
 */
export async function signupCustomer(input: unknown): Promise<SignupResult> {
  const parsed = signupSchema.safeParse(input);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    return {
      ok: false,
      error: firstIssue
        ? `${firstIssue.path.join(".")}: ${firstIssue.message}`
        : "Please check the form and try again.",
    };
  }

  const { name, company, email, phone, password } = parsed.data;

  try {
    const payload = await getPayload({ config });

    const existing = await payload.find({
      collection: "customers",
      where: { email: { equals: email.toLowerCase() } },
      limit: 1,
      depth: 0,
      overrideAccess: true,
    });
    if (existing.docs[0]) {
      return {
        ok: false,
        error: "An account with this email already exists. Please sign in.",
      };
    }

    const client = await findOrCreateClient(payload, {
      name: company || name,
      email,
      phone,
    });

    const customer = await payload.create({
      collection: "customers",
      overrideAccess: true,
      data: {
        name,
        company: company || undefined,
        phone: phone || undefined,
        email: email.toLowerCase(),
        password,
        client: client.id,
      },
    });

    return { ok: true, customerId: customer.id };
  } catch {
    return {
      ok: false,
      error: "We could not create your account right now — please try again.",
    };
  }
}

async function findOrCreateClient(
  payload: Awaited<ReturnType<typeof getPayload>>,
  input: { name: string; email: string; phone: string }
): Promise<Client> {
  const existing = await payload.find({
    collection: "clients",
    where: { email: { equals: input.email.toLowerCase() } },
    limit: 1,
    depth: 0,
    overrideAccess: true,
  });
  if (existing.docs[0]) return existing.docs[0];

  return payload.create({
    collection: "clients",
    overrideAccess: true,
    data: {
      name: input.name,
      email: input.email.toLowerCase(),
      phone: input.phone || undefined,
    },
  });
}
