import { MigrateDownArgs, MigrateUpArgs, sql } from "@payloadcms/db-postgres";

/**
 * Payment event audit fields: adds the provider `reference`, `gross`,
 * `currency` and normalized `outcome` on `payment_events` so a non-paid
 * attempt carries the capture id and amount an operator needs to look it up in
 * the provider dashboard, and adds the terminal `recorded` status for
 * non-paid rows (never applied to the order).
 *
 * Additive and idempotent — guarded (IF NOT EXISTS) so re-running is safe.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TYPE "public"."enum_payment_events_status" ADD VALUE IF NOT EXISTS 'recorded';

  ALTER TABLE "payment_events" ADD COLUMN IF NOT EXISTS "reference" varchar;
  ALTER TABLE "payment_events" ADD COLUMN IF NOT EXISTS "gross" numeric;
  ALTER TABLE "payment_events" ADD COLUMN IF NOT EXISTS "currency" varchar;
  ALTER TABLE "payment_events" ADD COLUMN IF NOT EXISTS "outcome" varchar;`);
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "payment_events" DROP COLUMN IF EXISTS "outcome";
  ALTER TABLE "payment_events" DROP COLUMN IF EXISTS "currency";
  ALTER TABLE "payment_events" DROP COLUMN IF EXISTS "gross";
  ALTER TABLE "payment_events" DROP COLUMN IF EXISTS "reference";`);
}
