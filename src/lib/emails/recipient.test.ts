// @vitest-environment node
import type { Client, Order } from "@/payload-types";
import type { Payload } from "payload";
import { describe, expect, it, vi } from "vitest";
import { clientEmailAddress, resolveOrderRecipient } from "./recipient";

function orderWith(client: Order["client"]): Order {
  return { id: 1530, orderNumber: "GEM-1530", client } as Order;
}

function makePayload(args: {
  client?: Partial<Client> | null;
  loginCount?: number;
}) {
  const findByID = vi.fn(async () => (args.client ?? null) as Client | null);
  const count = vi.fn(async () => ({ totalDocs: args.loginCount ?? 0 }));
  const payload = { findByID, count } as unknown as Payload;
  return { payload, findByID, count };
}

describe("clientEmailAddress", () => {
  it("prefers client.email then the first contact email", () => {
    expect(
      clientEmailAddress({
        email: "  orders@client.example ",
        contacts: [{ email: "contact@client.example" }],
      } as Client)
    ).toBe("orders@client.example");
    expect(
      clientEmailAddress({
        email: "  ",
        contacts: [{ email: "" }, { email: "contact@client.example" }],
      } as Client)
    ).toBe("contact@client.example");
    expect(
      clientEmailAddress({
        email: null,
        contacts: [],
      } as unknown as Client)
    ).toBeNull();
    expect(clientEmailAddress(null)).toBeNull();
  });
});

describe("resolveOrderRecipient", () => {
  it("uses the client email and reports a customer login", async () => {
    const { payload, count } = makePayload({
      client: {
        id: 42,
        name: "Harbourline Coffee Roasters",
        email: "amina@harbourline.example",
        contacts: [
          { name: "Amina Okonkwo", email: "amina@harbourline.example" },
        ],
      },
      loginCount: 1,
    });

    const recipient = await resolveOrderRecipient(payload, orderWith(42));
    expect(recipient).toEqual({
      email: "amina@harbourline.example",
      name: "Amina Okonkwo",
      hasCustomerLogin: true,
    });
    expect(count).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: "customers",
        where: { client: { equals: 42 } },
      })
    );
  });

  it("falls back to the first contact email and uses the client name when it does not match", async () => {
    const { payload } = makePayload({
      client: {
        id: 42,
        name: "Harbourline Coffee Roasters",
        email: "",
        contacts: [
          { name: "", email: "" },
          { name: "Billing Contact", email: "billing@harbourline.example" },
        ],
      },
      loginCount: 0,
    });

    const recipient = await resolveOrderRecipient(payload, orderWith(42));
    expect(recipient).toEqual({
      email: "billing@harbourline.example",
      name: "Billing Contact",
      hasCustomerLogin: false,
    });
  });

  it("uses an already-populated client without re-fetching it", async () => {
    const { payload, findByID } = makePayload({});
    const recipient = await resolveOrderRecipient(
      payload,
      orderWith({
        id: 42,
        name: "Harbourline",
        email: "hello@harbourline.example",
        contacts: [],
      } as unknown as Order["client"])
    );
    expect(recipient?.email).toBe("hello@harbourline.example");
    expect(findByID).not.toHaveBeenCalled();
  });

  it("returns null for a missing client or an implausible/absent email", async () => {
    const missing = makePayload({ client: null });
    expect(
      await resolveOrderRecipient(missing.payload, orderWith(42))
    ).toBeNull();

    const invalid = makePayload({
      client: { id: 42, name: "X", email: "not-an-email", contacts: [] },
    });
    expect(
      await resolveOrderRecipient(invalid.payload, orderWith(42))
    ).toBeNull();

    const none = makePayload({
      client: { id: 42, name: "X", email: null, contacts: [] },
    });
    expect(await resolveOrderRecipient(none.payload, orderWith(42))).toBeNull();
  });

  it("treats a failing customer count as no login instead of throwing", async () => {
    const { payload } = makePayload({
      client: { id: 42, name: "X", email: "x@client.example", contacts: [] },
    });
    (
      payload.count as unknown as ReturnType<typeof vi.fn>
    ).mockRejectedValueOnce(new Error("db down"));
    const recipient = await resolveOrderRecipient(payload, orderWith(42));
    expect(recipient?.hasCustomerLogin).toBe(false);
  });
});
