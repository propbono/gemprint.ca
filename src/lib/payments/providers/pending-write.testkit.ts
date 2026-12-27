/**
 * Test-only fakes for the conditional pending-payment write (`pending-write.ts`).
 * Imported by tests only — never by production code.
 *
 * The fake pool models one `orders` row per id and applies the SAME contract the
 * real SQL statement encodes:
 *
 * - the statement it is handed must be the conditional one (an `UPDATE` whose
 *   WHERE clause restricts `payment_status` to `'unpaid'`/`'pending'`), so a
 *   regression back to an unconditional write makes every provider test fail;
 * - only a row whose status is `unpaid` or `pending` matches (returns
 *   `rowCount: 1`) — `paid`, `refunded` and `failed` rows match nothing
 *   (`rowCount: 0`) and keep their status, provider and reference;
 * - a supplied reference overwrites the row's reference, an omitted one
 *   (`null`, the Interac rail) leaves any existing reference untouched
 *   (Postgres `COALESCE($3, "payment_reference")`).
 *
 * This is a mock contract, not real SQL concurrency: the test environment has
 * no Postgres, so the atomicity of the statement itself is a property of the
 * single `UPDATE ... WHERE ...` it issues (see `pending-write.test.ts`).
 */

import type { PendingWritePool } from "./pending-write";

/** The SQL shapes the fake pool accepts, mirroring the real guard. */
const CONDITIONAL_GUARD_PATTERN =
  /"payment_status"\s+IN\s*\(\s*'unpaid'\s*,\s*'pending'\s*\)/i;

export type FakeOrderRow = {
  id: number;
  paymentStatus: string;
  paymentProvider: string | null;
  paymentReference: string | null;
};

export type FakeOrdersQuery = {
  text: string;
  values?: unknown[];
};

type FakeClient = {
  query(
    text: string,
    values?: unknown[]
  ): Promise<{
    rowCount: number;
    rows: unknown[];
  }>;
  release(): void;
};

/** Reject anything that is not the single conditional pending statement. */
function assertConditionalUpdate(text: string): void {
  if (!/^\s*UPDATE\s+"orders"/i.test(text)) {
    throw new Error(`unexpected statement: ${text}`);
  }
  if (!CONDITIONAL_GUARD_PATTERN.test(text)) {
    throw new Error("pending write is not conditional on payment_status");
  }
}

const CLAIMABLE_STATUSES = new Set(["unpaid", "pending"]);

function buildFakeClient(fake: FakeOrdersPool): FakeClient {
  const rows = fake.rows;
  return {
    async query(text: string, values?: unknown[]) {
      fake.queries.push({ text, values });
      assertConditionalUpdate(text);
      const [rawId, providerId, reference] = (values ?? []) as [
        number | string,
        string,
        string | null | undefined,
      ];
      const row = rows.get(Number(rawId));
      if (!row) {
        return { rowCount: 0, rows: [] };
      }
      // The WHERE guard: only an unpaid/pending row matches, so a paid/refunded
      // row is never written and its paid reference is never clobbered.
      if (!CLAIMABLE_STATUSES.has(row.paymentStatus)) {
        return { rowCount: 0, rows: [] };
      }
      row.paymentStatus = "pending";
      row.paymentProvider = providerId;
      // COALESCE($3, "payment_reference"): an omitted reference keeps the old one.
      if (reference != null) {
        row.paymentReference = reference;
      }
      return { rowCount: 1, rows: [{ id: row.id }] };
    },
    release() {
      fake.releases += 1;
    },
  };
}

export type FakeOrdersPool = {
  pool: PendingWritePool;
  rows: Map<number, FakeOrderRow>;
  queries: FakeOrdersQuery[];
  /** How many times a checked-out client was released. */
  releases: number;
};

/**
 * An in-memory `orders` table behind a `PendingWritePool`-shaped fake.
 * `initial` seeds the rows (id + payment status); a row's provider/reference
 * can be seeded too so a test can assert a paid reference is never clobbered.
 */
export function createFakeOrdersPool(
  initial: Array<Partial<FakeOrderRow> & { id: number; paymentStatus: string }>
): FakeOrdersPool {
  const rows = new Map<number, FakeOrderRow>();
  for (const seed of initial) {
    rows.set(Number(seed.id), {
      id: Number(seed.id),
      paymentStatus: seed.paymentStatus,
      paymentProvider: seed.paymentProvider ?? null,
      paymentReference: seed.paymentReference ?? null,
    });
  }

  const fake: FakeOrdersPool = {
    rows,
    queries: [],
    releases: 0,
    pool: {
      async connect() {
        return buildFakeClient(fake);
      },
    },
  };

  return fake;
}

/** A pool whose `connect()` rejects, standing in for a database outage. */
export function createFailingPool(): FakeOrdersPool {
  const fake: FakeOrdersPool = {
    rows: new Map(),
    queries: [],
    releases: 0,
    pool: {
      async connect() {
        throw new Error("db down");
      },
    },
  };
  return fake;
}
