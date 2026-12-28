import { MigrateDownArgs, MigrateUpArgs, sql } from "@payloadcms/db-postgres";

/**
 * Timestamp stored when the Wave payment intent is claimed, so a concurrent
 * caller that reconciles a still-in-flight attempt does not clear and repeat
 * the payment. Additive and idempotent (IF NOT EXISTS) so re-running the
 * concurrent-deploy retry in `scripts/db-setup.mjs` is safe.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "wave_payment_claimed_at" timestamp(3) with time zone;`);
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "orders" DROP COLUMN IF EXISTS "wave_payment_claimed_at";`);
}
