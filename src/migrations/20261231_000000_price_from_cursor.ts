import { MigrateDownArgs, MigrateUpArgs, sql } from "@payloadcms/db-postgres";

/**
 * Price cache rework: adds the `pricing.price_from_cursor` column for the
 * nightly from-price min scan resume state (`productId:offset`).
 *
 * Additive and idempotent — the statement is guarded (IF NOT EXISTS) so
 * re-running, including the concurrent-deploy retry in `scripts/db-setup.mjs`,
 * is safe.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "pricing" ADD COLUMN IF NOT EXISTS "price_from_cursor" varchar;`);
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "pricing" DROP COLUMN IF EXISTS "price_from_cursor";`);
}
