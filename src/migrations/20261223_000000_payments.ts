import { MigrateDownArgs, MigrateUpArgs, sql } from '@payloadcms/db-postgres'

/**
 * Payments foundation: adds the order payment fields (free-text provider id +
 * payment status / reference / amounts / timestamp) and the `payment_events`
 * webhook dedupe table (unique on provider + event_id).
 *
 * Additive and idempotent — every statement is guarded (IF NOT EXISTS / DO
 * blocks) so re-running, including the concurrent-deploy retry in
 * `scripts/db-setup.mjs`, is safe.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   DO $$ BEGIN
     IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'enum_orders_payment_status') THEN
       CREATE TYPE "public"."enum_orders_payment_status" AS ENUM('unpaid', 'pending', 'paid', 'failed', 'refunded');
     END IF;
   END $$;

  ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "payment_provider" varchar;
  ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "payment_status" "enum_orders_payment_status" DEFAULT 'unpaid' NOT NULL;
  ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "payment_reference" varchar;
  ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "payment_gross" numeric;
  ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "payment_fee" numeric;
  ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "paid_at" timestamp(3) with time zone;
  ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "operator_payment_confirmed" boolean DEFAULT false;

  UPDATE "orders" SET "payment_status" = 'paid'
  WHERE "payment_status" = 'unpaid'
    AND (
      "job_status" IN ('paid', 'sent_to_sinalite', 'in_production', 'shipped', 'delivered')
      OR (
        "job_status" = 'on_hold'
        AND "status_before_hold" IN ('paid', 'sent_to_sinalite', 'in_production', 'shipped', 'delivered')
      )
    );

  CREATE TABLE IF NOT EXISTS "payment_events" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"provider" varchar NOT NULL,
  	"event_id" varchar NOT NULL,
  	"type" varchar,
  	"order_id" varchar,
  	"received_at" timestamp(3) with time zone NOT NULL,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  CREATE UNIQUE INDEX IF NOT EXISTS "payment_events_provider_event_id_idx" ON "payment_events" USING btree ("provider", "event_id");
  CREATE INDEX IF NOT EXISTS "payment_events_order_id_idx" ON "payment_events" USING btree ("order_id");
  CREATE INDEX IF NOT EXISTS "payment_events_received_at_idx" ON "payment_events" USING btree ("received_at");
  CREATE INDEX IF NOT EXISTS "payment_events_updated_at_idx" ON "payment_events" USING btree ("updated_at");
  CREATE INDEX IF NOT EXISTS "payment_events_created_at_idx" ON "payment_events" USING btree ("created_at");

  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN IF NOT EXISTS "payment_events_id" integer;
  DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payload_locked_documents_rels_payment_events_fk') THEN
      ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_payment_events_fk" FOREIGN KEY ("payment_events_id") REFERENCES "public"."payment_events"("id") ON DELETE cascade ON UPDATE no action;
    END IF;
  END $$;
  CREATE INDEX IF NOT EXISTS "payload_locked_documents_rels_payment_events_id_idx" ON "payload_locked_documents_rels" USING btree ("payment_events_id");`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT IF EXISTS "payload_locked_documents_rels_payment_events_fk";
  DROP INDEX IF EXISTS "payload_locked_documents_rels_payment_events_id_idx";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN IF EXISTS "payment_events_id";
  DROP TABLE IF EXISTS "payment_events" CASCADE;
  ALTER TABLE "orders" DROP COLUMN IF EXISTS "operator_payment_confirmed";
  ALTER TABLE "orders" DROP COLUMN IF EXISTS "paid_at";
  ALTER TABLE "orders" DROP COLUMN IF EXISTS "payment_fee";
  ALTER TABLE "orders" DROP COLUMN IF EXISTS "payment_gross";
  ALTER TABLE "orders" DROP COLUMN IF EXISTS "payment_reference";
  ALTER TABLE "orders" DROP COLUMN IF EXISTS "payment_status";
  ALTER TABLE "orders" DROP COLUMN IF EXISTS "payment_provider";
  DROP TYPE IF EXISTS "public"."enum_orders_payment_status";`)
}
