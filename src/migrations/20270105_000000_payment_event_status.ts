import { MigrateDownArgs, MigrateUpArgs, sql } from "@payloadcms/db-postgres";

/**
 * Payment event apply state: adds the `status` enum on `payment_events`
 * (`claimed` while the outcome is being applied, `applied` once the order
 * mutation commits) so a redelivery of a claimed-but-not-applied event
 * re-attempts instead of being answered 200 as already seen.
 *
 * Additive and idempotent — guarded (IF NOT EXISTS) so re-running is safe.
 * Existing rows were written by the old apply-then-record router, so they
 * backfill as `applied`; only new inserts default to `claimed`.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   DO $$ BEGIN
     IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'enum_payment_events_status') THEN
       CREATE TYPE "public"."enum_payment_events_status" AS ENUM('claimed', 'applied');
     END IF;
   END $$;

  ALTER TABLE "payment_events" ADD COLUMN IF NOT EXISTS "status" "enum_payment_events_status" DEFAULT 'applied' NOT NULL;

  ALTER TABLE "payment_events" ALTER COLUMN "status" SET DEFAULT 'claimed';`);
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "payment_events" DROP COLUMN IF EXISTS "status";
  DROP TYPE IF EXISTS "public"."enum_payment_events_status";`);
}
