/**
 * Minimal Postgres-pool surface for the single-statement conditional writes
 * shared by the payment pending-write (`payments/providers/pending-write.ts`)
 * and the Wave slot claims (`wave/service.ts`).
 *
 * Payload's postgres adapter exposes a `pg` pool on `payload.db.pool`. Both
 * callers only need to discover that pool, check out a client, run one
 * statement, count the affected rows and release the client. Keeping that
 * here means the two conditional-write sites never drift on how the pool is
 * found or how an `UPDATE ... RETURNING` row count is read.
 */

export type DbQueryResult = {
  rowCount?: number | null;
  rows?: unknown[];
};

export type DbPoolClient = {
  query(text: string, values?: unknown[]): Promise<DbQueryResult>;
  release(): void;
};

export type DbPool = {
  connect(): Promise<DbPoolClient>;
};

/** The Postgres pool behind Payload's postgres adapter, or `null` when absent. */
export function poolFromPayload(
  payload:
    | {
        db?: unknown;
      }
    | null
    | undefined
): DbPool | null {
  const db = payload?.db as unknown as { pool?: DbPool } | null | undefined;
  const pool = db?.pool;
  return pool && typeof pool.connect === "function" ? pool : null;
}

/** Run `fn` against a checked-out client, always releasing it afterwards. */
export async function withPoolClient<T>(
  pool: DbPool,
  fn: (client: DbPoolClient) => Promise<T>
): Promise<T> {
  const client = await pool.connect();
  try {
    return await fn(client);
  } finally {
    client.release();
  }
}

/** The number of rows an executed statement affected. */
export function affectedRowCount(result: DbQueryResult): number {
  if (typeof result.rowCount === "number") return result.rowCount;
  return Array.isArray(result.rows) ? result.rows.length : 0;
}
