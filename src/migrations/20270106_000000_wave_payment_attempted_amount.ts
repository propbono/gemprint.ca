import { MigrateDownArgs, MigrateUpArgs, sql } from "@payloadcms/db-postgres";

/**
 * Amount captured when the Wave payment intent is claimed, so a retry after a
 * lost Wave response reconciles against the attempted amount instead of the
 * live (possibly edited) order total.
 *
 * Additive and idempotent — every statement is guarded (IF NOT EXISTS) so
 * re-running, including the concurrent-deploy retry in
 * `scripts/db-setup.mjs`, is safe.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "wave_payment_attempted_amount" numeric;`);
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "orders" DROP COLUMN IF EXISTS "wave_payment_attempted_amount";`);
}
