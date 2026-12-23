import { MigrateDownArgs, MigrateUpArgs, sql } from "@payloadcms/db-postgres";

/**
 * Wave status sweep cursor: adds `wave_status_synced_at` on `orders` so the
 * automatic status sweep can advance a per-order cursor on every successful
 * poll (even when the mirrored status did not change), which keeps the
 * least-recently-updated batch rotating through every open order.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "wave_status_synced_at" timestamp(3) with time zone;`);
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "orders" DROP COLUMN IF EXISTS "wave_status_synced_at";`);
}
