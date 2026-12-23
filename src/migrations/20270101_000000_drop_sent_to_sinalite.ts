import { MigrateDownArgs, MigrateUpArgs, sql } from "@payloadcms/db-postgres";

/**
 * Removes the obsolete `sent_to_sinalite` job status.
 *
 * The SinaLite hand-off step is dropped from the job flow, which becomes
 * `quote -> paid -> in_production -> shipped -> delivered`. Existing orders
 * sitting at `sent_to_sinalite` were already in the production phase from the
 * operator's point of view, so they are folded into `in_production` — a
 * semantic merge, not a data deletion (no customer-visible data is lost).
 *
 * Postgres cannot drop a single value from an enum inside a transaction, so we
 * follow drizzle-kit's own strategy: detach the column, drop and recreate the
 * type without the value, then re-attach the column. The whole block is guarded
 * by a check for the stale value, so re-running (including the concurrent
 * deploy retry in `scripts/db-setup.mjs`) is a no-op.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   DO $$
   DECLARE
     has_stale_value boolean;
   BEGIN
     SELECT EXISTS (
       SELECT 1
       FROM pg_type t
       JOIN pg_enum e ON e.enumtypid = t.oid
       WHERE t.typname = 'enum_orders_job_status'
         AND e.enumlabel = 'sent_to_sinalite'
     ) INTO has_stale_value;

     IF has_stale_value THEN
       -- Fold the obsolete status into the production step before removing it.
       UPDATE "orders" SET "job_status" = 'in_production'
         WHERE "job_status" = 'sent_to_sinalite';
       UPDATE "orders" SET "status_before_hold" = 'in_production'
         WHERE "status_before_hold" = 'sent_to_sinalite';

       -- Recreate the enum without 'sent_to_sinalite'. The column default is
       -- dropped first so the type change never has to coerce an enum literal.
       ALTER TABLE "orders" ALTER COLUMN "job_status" DROP DEFAULT;
       ALTER TABLE "orders" ALTER COLUMN "job_status" SET DATA TYPE text;
       DROP TYPE "public"."enum_orders_job_status";
       CREATE TYPE "public"."enum_orders_job_status" AS ENUM('quote', 'paid', 'in_production', 'shipped', 'delivered', 'on_hold', 'cancelled');
       ALTER TABLE "orders" ALTER COLUMN "job_status" SET DATA TYPE "public"."enum_orders_job_status"
         USING "job_status"::"public"."enum_orders_job_status";
       ALTER TABLE "orders" ALTER COLUMN "job_status" SET DEFAULT 'quote';
     END IF;
   END $$;`);
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DO $$
   DECLARE
     has_value boolean;
   BEGIN
     SELECT EXISTS (
       SELECT 1
       FROM pg_type t
       JOIN pg_enum e ON e.enumtypid = t.oid
       WHERE t.typname = 'enum_orders_job_status'
         AND e.enumlabel = 'sent_to_sinalite'
     ) INTO has_value;

     IF NOT has_value THEN
       ALTER TABLE "orders" ALTER COLUMN "job_status" DROP DEFAULT;
       ALTER TABLE "orders" ALTER COLUMN "job_status" SET DATA TYPE text;
       DROP TYPE "public"."enum_orders_job_status";
       CREATE TYPE "public"."enum_orders_job_status" AS ENUM('quote', 'paid', 'sent_to_sinalite', 'in_production', 'shipped', 'delivered', 'on_hold', 'cancelled');
       ALTER TABLE "orders" ALTER COLUMN "job_status" SET DATA TYPE "public"."enum_orders_job_status"
         USING "job_status"::"public"."enum_orders_job_status";
       ALTER TABLE "orders" ALTER COLUMN "job_status" SET DEFAULT 'quote';
     END IF;
   END $$;`);
}
