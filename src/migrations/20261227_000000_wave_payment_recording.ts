import { MigrateDownArgs, MigrateUpArgs, sql } from "@payloadcms/db-postgres";

/**
 * Wave payment recording: adds the idempotency fields on `orders` that track
 * when a payment was mirrored onto the order's Wave invoice
 * (`wave_payment_id`, `wave_payment_recorded_at`). Both are additive and
 * idempotent (guarded with ADD COLUMN IF NOT EXISTS).
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "wave_payment_id" varchar;
  ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "wave_payment_recorded_at" timestamp(3) with time zone;`);
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "orders" DROP COLUMN IF EXISTS "wave_payment_recorded_at";
  ALTER TABLE "orders" DROP COLUMN IF EXISTS "wave_payment_id";`);
}
