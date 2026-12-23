import { MigrateDownArgs, MigrateUpArgs, sql } from "@payloadcms/db-postgres";

/**
 * Order shipping tracking: adds the operator-entered carrier, tracking number
 * and optional tracking URL shown to the customer on the order detail page
 * once an order ships.
 *
 * Additive and idempotent — each statement is guarded (IF NOT EXISTS) so
 * re-running, including the concurrent-deploy retry in `scripts/db-setup.mjs`,
 * is safe.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "tracking_carrier" varchar;
  ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "tracking_number" varchar;
  ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "tracking_url" varchar;`);
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "orders" DROP COLUMN IF EXISTS "tracking_url";
  ALTER TABLE "orders" DROP COLUMN IF EXISTS "tracking_number";
  ALTER TABLE "orders" DROP COLUMN IF EXISTS "tracking_carrier";`);
}
