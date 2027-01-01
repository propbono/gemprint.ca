import { bumpPriceRowsVersion } from "./cache";

type TransactionIncoming = string | number | Promise<number | string>;

type TransactionMethod = (
  transactionID: TransactionIncoming
) => Promise<unknown> | unknown;

type TransactionalDb = {
  commitTransaction?: TransactionMethod;
  rollbackTransaction?: TransactionMethod;
};

const pendingBumps = new Map<string, Set<number>>();

async function transactionKey(
  transactionID: TransactionIncoming | null | undefined
): Promise<string | null> {
  if (transactionID == null) return null;
  const resolved = await transactionID;
  if (resolved == null) return null;
  const key = String(resolved);
  return key === "" ? null : key;
}

/** Queue a product's cache-version bump until its write transaction commits. */
export async function bumpPriceRowsVersionAfterCommit(
  productIds: number[],
  transactionID?: TransactionIncoming | null
): Promise<void> {
  const unique = [...new Set(productIds)].filter((id) => Number.isInteger(id));
  if (unique.length === 0) return;
  const key = await transactionKey(transactionID);
  if (key == null) {
    await Promise.all(unique.map((id) => bumpPriceRowsVersion(id)));
    return;
  }
  let pending = pendingBumps.get(key);
  if (!pending) {
    pending = new Set<number>();
    pendingBumps.set(key, pending);
  }
  for (const id of unique) pending.add(id);
}

/**
 * Publish queued price-cache invalidations only after the database commits the
 * transaction that wrote the rows, and discard them when it rolls back.
 */
export function installPostCommitPriceCacheInvalidation(db: unknown): void {
  const transactional = db as TransactionalDb;
  const commit = transactional.commitTransaction;
  const rollback = transactional.rollbackTransaction;
  if (typeof commit !== "function" || typeof rollback !== "function") {
    throw new TypeError(
      "installPostCommitPriceCacheInvalidation requires a runtime database adapter"
    );
  }
  transactional.commitTransaction = async (
    transactionID: TransactionIncoming
  ) => {
    const key = await transactionKey(transactionID);
    let result: unknown;
    try {
      result = await commit.call(db, transactionID);
    } catch (error) {
      if (key != null) pendingBumps.delete(key);
      throw error;
    }
    const productIds = key != null ? pendingBumps.get(key) : undefined;
    if (key != null) pendingBumps.delete(key);
    if (productIds && productIds.size > 0) {
      await Promise.all(
        [...productIds].map((id) => bumpPriceRowsVersion(id).catch(() => {}))
      );
    }
    return result;
  };
  transactional.rollbackTransaction = async (
    transactionID: TransactionIncoming
  ) => {
    const key = await transactionKey(transactionID);
    if (key != null) pendingBumps.delete(key);
    return rollback.call(db, transactionID);
  };
}
