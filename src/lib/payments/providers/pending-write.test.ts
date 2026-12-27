import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  CLAIM_PENDING_SQL,
  PENDING_CLAIMABLE_STATUSES,
  claimPendingOrder,
  claimPendingPayment,
  claimPendingPaymentWithPool,
  pendingWritePoolFrom,
  type PendingWritePool,
} from "./pending-write";
import {
  createFailingPool,
  createFakeOrdersPool,
} from "./pending-write.testkit";

const mocks = vi.hoisted(() => ({ getPayload: vi.fn() }));

vi.mock("payload", async (importOriginal) => {
  const actual = await importOriginal<typeof import("payload")>();
  return { ...actual, getPayload: mocks.getPayload };
});

/** The `IN (...)` status list the statement's guard actually allows. */
function guardStatuses(sql: string): string[] {
  const match = sql.match(/WHERE[\s\S]*?"payment_status"\s+IN\s*\(([^)]*)\)/i);
  if (!match) return [];
  return match[1]
    .split(",")
    .map((part) => part.trim().replace(/^'|'$/g, ""))
    .filter((part) => part !== "");
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("the conditional pending statement", () => {
  it("is one UPDATE on orders guarded by the unpaid/pending status list", () => {
    expect(CLAIM_PENDING_SQL).toMatch(/^\s*UPDATE "orders"\s+SET\b/i);
    expect(CLAIM_PENDING_SQL).toContain(`"payment_status" = 'pending'`);
    expect(CLAIM_PENDING_SQL).toMatch(/WHERE "id" = \$1/);
    expect(CLAIM_PENDING_SQL).toContain(`RETURNING "id"`);
    // Exactly one statement, so Postgres applies the predicate and the row
    // update atomically (no read-then-write window).
    expect(
      CLAIM_PENDING_SQL.split(";").filter((s) => s.trim() !== "")
    ).toHaveLength(1);
    expect(CLAIM_PENDING_SQL).not.toMatch(/\bSELECT\b/i);
  });

  it("only ever matches unpaid and pending — never paid, refunded or failed", () => {
    expect([...PENDING_CLAIMABLE_STATUSES]).toEqual(["unpaid", "pending"]);
    expect(guardStatuses(CLAIM_PENDING_SQL)).toEqual(["unpaid", "pending"]);
    for (const blocked of ["paid", "refunded", "failed"]) {
      expect(guardStatuses(CLAIM_PENDING_SQL)).not.toContain(blocked);
    }
  });

  it("keeps an existing payment_reference when no new one is supplied", () => {
    expect(CLAIM_PENDING_SQL).toMatch(
      /"payment_reference" = COALESCE\(\$3, "payment_reference"\)/i
    );
  });
});

describe("claimPendingPaymentWithPool", () => {
  it("writes pending for an unpaid order and reports the claim", async () => {
    const fake = createFakeOrdersPool([{ id: 7, paymentStatus: "unpaid" }]);

    const claimed = await claimPendingPaymentWithPool(fake.pool, {
      orderId: 7,
      providerId: "stripe",
      paymentReference: "cs_123",
    });

    expect(claimed).toBe(true);
    expect(fake.rows.get(7)).toEqual({
      id: 7,
      paymentStatus: "pending",
      paymentProvider: "stripe",
      paymentReference: "cs_123",
    });
    expect(fake.queries).toHaveLength(1);
    expect(fake.queries[0].values).toEqual([7, "stripe", "cs_123"]);
    expect(fake.releases).toBe(1);
  });

  it("writes pending for an order that is already pending (a retry)", async () => {
    const fake = createFakeOrdersPool([
      {
        id: 7,
        paymentStatus: "pending",
        paymentProvider: "stripe",
        paymentReference: "cs_old",
      },
    ]);

    const claimed = await claimPendingPaymentWithPool(fake.pool, {
      orderId: 7,
      providerId: "paypal",
      paymentReference: "PAYPAL-1",
    });

    expect(claimed).toBe(true);
    expect(fake.rows.get(7)).toMatchObject({
      paymentStatus: "pending",
      paymentProvider: "paypal",
      paymentReference: "PAYPAL-1",
    });
  });

  it.each([
    ["paid", "stripe", "pi_paid_reference"],
    ["refunded", "stripe", "pi_refunded_reference"],
    ["failed", "paypal", "PAYPAL-failed"],
  ])(
    "writes nothing and reports a lost claim for a %s order, keeping its paid reference",
    async (status, provider, reference) => {
      const fake = createFakeOrdersPool([
        {
          id: 7,
          paymentStatus: status,
          paymentProvider: provider,
          paymentReference: reference,
        },
      ]);

      const claimed = await claimPendingPaymentWithPool(fake.pool, {
        orderId: 7,
        providerId: "interac",
      });

      expect(claimed).toBe(false);
      expect(fake.rows.get(7)).toEqual({
        id: 7,
        paymentStatus: status,
        paymentProvider: provider,
        paymentReference: reference,
      });
      expect(fake.releases).toBe(1);
    }
  );

  it("leaves an existing reference untouched when the claim has none (Interac)", async () => {
    const fake = createFakeOrdersPool([
      {
        id: 7,
        paymentStatus: "unpaid",
        paymentReference: "cs_previous",
      },
    ]);

    const claimed = await claimPendingPaymentWithPool(fake.pool, {
      orderId: 7,
      providerId: "interac",
    });

    expect(claimed).toBe(true);
    expect(fake.queries[0].values).toEqual([7, "interac", null]);
    expect(fake.rows.get(7)).toMatchObject({
      paymentStatus: "pending",
      paymentProvider: "interac",
      paymentReference: "cs_previous",
    });
  });

  it("reports a lost claim when the order row does not exist", async () => {
    const fake = createFakeOrdersPool([{ id: 99, paymentStatus: "unpaid" }]);

    const claimed = await claimPendingPaymentWithPool(fake.pool, {
      orderId: 7,
      providerId: "stripe",
      paymentReference: "cs_123",
    });

    expect(claimed).toBe(false);
    expect(fake.rows.has(7)).toBe(false);
  });

  it("treats a zero/absent row count as a lost claim", async () => {
    const emptyResultPool: PendingWritePool = {
      async connect() {
        return {
          async query() {
            return { rowCount: null, rows: [] };
          },
          release() {},
        };
      },
    };

    await expect(
      claimPendingPaymentWithPool(emptyResultPool, {
        orderId: 7,
        providerId: "stripe",
      })
    ).resolves.toBe(false);
  });

  it("releases the client and propagates a database error", async () => {
    let released = 0;
    const brokenPool: PendingWritePool = {
      async connect() {
        return {
          async query() {
            throw new Error("connection terminated");
          },
          release() {
            released += 1;
            return undefined;
          },
        };
      },
    };

    await expect(
      claimPendingPaymentWithPool(brokenPool, {
        orderId: 7,
        providerId: "stripe",
      })
    ).rejects.toThrow("connection terminated");
    expect(released).toBe(1);
  });
});

describe("claimPendingPayment (Payload pool lookup)", () => {
  it("finds the pool behind the postgres adapter and runs the claim", async () => {
    const fake = createFakeOrdersPool([{ id: 7, paymentStatus: "unpaid" }]);

    const claimed = await claimPendingPayment(
      { db: { pool: fake.pool } } as unknown as Parameters<
        typeof claimPendingPayment
      >[0],
      { orderId: 7, providerId: "stripe", paymentReference: "cs_1" }
    );

    expect(claimed).toBe(true);
    expect(fake.rows.get(7)?.paymentStatus).toBe("pending");
  });

  it("throws when the payload instance exposes no Postgres pool", async () => {
    await expect(
      claimPendingPayment(
        { db: {} } as unknown as Parameters<typeof claimPendingPayment>[0],
        { orderId: 7, providerId: "stripe" }
      )
    ).rejects.toThrow(/Postgres pool/);
  });

  it("pendingWritePoolFrom ignores a payload without a usable pool", () => {
    expect(
      pendingWritePoolFrom({ db: {} } as unknown as Parameters<
        typeof pendingWritePoolFrom
      >[0])
    ).toBeNull();
    expect(
      pendingWritePoolFrom(
        {} as unknown as Parameters<typeof pendingWritePoolFrom>[0]
      )
    ).toBeNull();
  });
});

describe("claimPendingOrder (provider entry point)", () => {
  it("reports `claimed` when the order was still unpaid/pending", async () => {
    const fake = createFakeOrdersPool([{ id: 7, paymentStatus: "unpaid" }]);
    mocks.getPayload.mockResolvedValue({ db: { pool: fake.pool } });

    await expect(
      claimPendingOrder({
        orderId: 7,
        providerId: "paypal",
        paymentReference: "PAYPAL-1",
      })
    ).resolves.toBe("claimed");
  });

  it("reports `rejected` when the order is already paid or refunded", async () => {
    for (const paymentStatus of ["paid", "refunded"]) {
      const fake = createFakeOrdersPool([{ id: 7, paymentStatus }]);
      mocks.getPayload.mockResolvedValue({ db: { pool: fake.pool } });

      await expect(
        claimPendingOrder({
          orderId: 7,
          providerId: "paypal",
          paymentReference: "PAYPAL-1",
        })
      ).resolves.toBe("rejected");
      expect(fake.rows.get(7)?.paymentStatus).toBe(paymentStatus);
    }
  });

  it("reports `failed` (never throws) when the database is unreachable", async () => {
    const fake = createFailingPool();
    mocks.getPayload.mockResolvedValue({ db: { pool: fake.pool } });

    await expect(
      claimPendingOrder({ orderId: 7, providerId: "interac" })
    ).resolves.toBe("failed");
  });

  it("reports `failed` when Payload itself cannot be initialised", async () => {
    mocks.getPayload.mockRejectedValue(new Error("payload down"));

    await expect(
      claimPendingOrder({ orderId: 7, providerId: "interac" })
    ).resolves.toBe("failed");
  });
});
