import type { Payload } from "payload";
import { describe, expect, it, vi } from "vitest";
import { claimOrderPaid } from "./claim-order-paid";

type Client = {
  query: ReturnType<typeof vi.fn>;
  release: ReturnType<typeof vi.fn>;
};

function makePayload(queryImpl?: (...args: unknown[]) => unknown) {
  const client: Client = {
    query: vi.fn(queryImpl as never),
    release: vi.fn(),
  };
  const pool = { connect: vi.fn(async () => client) };
  const payload = { db: { pool } } as unknown as Payload;
  return { payload, pool, client };
}

describe("claimOrderPaid", () => {
  it("wins the claim when the conditional UPDATE returns a row", async () => {
    const { payload, client } = makePayload(async () => ({
      rows: [{ id: 1 }],
    }));

    const result = await claimOrderPaid(payload, {
      orderId: 1,
      provider: "stripe",
      reference: "pi_123",
      gross: 100,
      fee: 2.9,
      paidAtIso: "2026-01-02T00:00:00.000Z",
    });

    expect(result).toEqual({ claimed: true });

    const [sql, params] = client.query.mock.calls[0];
    // The atomic guard is the WHERE clause: only legal pre-paid states
    // (`unpaid`, `pending`) match; `paid`, `refunded`, and `failed` never do.
    expect(sql).toContain('UPDATE "orders"');
    expect(sql).toContain("\"payment_status\" IN ('unpaid', 'pending')");
    expect(sql).toContain('RETURNING "id"');
    // The claim never touches Wave-owned invoice state.
    expect(sql).not.toContain("invoice_status");
    expect(params).toEqual([
      "stripe",
      "pi_123",
      100,
      2.9,
      "2026-01-02T00:00:00.000Z",
      1,
    ]);
  });

  it("loses the claim when the row is already paid", async () => {
    const { payload } = makePayload(async () => ({ rows: [] }));

    const result = await claimOrderPaid(payload, {
      orderId: 1,
      provider: "stripe",
      reference: "pi_123",
      paidAtIso: "2026-01-02T00:00:00.000Z",
    });

    expect(result).toEqual({ claimed: false });
  });

  it("passes null for a missing gross/fee so existing values are preserved", async () => {
    const { payload, client } = makePayload(async () => ({ rows: [] }));

    await claimOrderPaid(payload, {
      orderId: 7,
      provider: "interac",
      reference: "GEM-1530",
      paidAtIso: "2026-01-02T00:00:00.000Z",
    });

    const [, params] = client.query.mock.calls[0];
    expect(params[2]).toBeNull();
    expect(params[3]).toBeNull();
  });

  it("releases the pool client after the claim", async () => {
    const { payload, client } = makePayload(async () => ({ rows: [] }));

    await claimOrderPaid(payload, {
      orderId: 1,
      provider: "stripe",
      reference: "pi_123",
      paidAtIso: "2026-01-02T00:00:00.000Z",
    });

    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it("throws when the payload has no database pool", async () => {
    const payload = {} as unknown as Payload;

    await expect(
      claimOrderPaid(payload, {
        orderId: 1,
        provider: "stripe",
        reference: "pi_123",
        paidAtIso: "2026-01-02T00:00:00.000Z",
      })
    ).rejects.toThrow("database pool unavailable");
  });
});
