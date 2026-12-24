import { MigrateDownArgs, MigrateUpArgs, sql } from "@payloadcms/db-postgres";

/**
 * Customer order emails foundation: adds the `email_log` table backing the
 * claim-then-send idempotency + audit log (see `src/collections/EmailLog.ts`).
 *
 * Additive and idempotent — every statement is guarded (IF NOT EXISTS / DO
 * blocks) so re-running, including the concurrent-deploy retry in
 * `scripts/db-setup.mjs`, is safe.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   DO $$ BEGIN
     IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'enum_email_log_type') THEN
       CREATE TYPE "public"."enum_email_log_type" AS ENUM('order-confirmation', 'payment-receipt', 'invoice-ready', 'shipped-tracking', 'order-cancelled');
     END IF;
   END $$;

  DO $$ BEGIN
     IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'enum_email_log_status') THEN
       CREATE TYPE "public"."enum_email_log_status" AS ENUM('pending', 'sent', 'failed', 'skipped');
     END IF;
   END $$;

  CREATE TABLE IF NOT EXISTS "email_log" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"key" varchar NOT NULL,
  	"order_id" integer,
  	"type" "enum_email_log_type" NOT NULL,
  	"recipient" varchar,
  	"subject" varchar,
  	"status" "enum_email_log_status" DEFAULT 'pending' NOT NULL,
  	"provider_id" varchar,
  	"error" varchar,
  	"attempts" numeric DEFAULT 0,
  	"sent_at" timestamp(3) with time zone,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'email_log_order_id_orders_id_fk') THEN
      ALTER TABLE "email_log" ADD CONSTRAINT "email_log_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE set null ON UPDATE no action;
    END IF;
  END $$;

  CREATE UNIQUE INDEX IF NOT EXISTS "email_log_key_idx" ON "email_log" USING btree ("key");
  CREATE INDEX IF NOT EXISTS "email_log_order_idx" ON "email_log" USING btree ("order_id");
  CREATE INDEX IF NOT EXISTS "email_log_updated_at_idx" ON "email_log" USING btree ("updated_at");
  CREATE INDEX IF NOT EXISTS "email_log_created_at_idx" ON "email_log" USING btree ("created_at");

  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN IF NOT EXISTS "email_log_id" integer;
  DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payload_locked_documents_rels_email_log_fk') THEN
      ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_email_log_fk" FOREIGN KEY ("email_log_id") REFERENCES "public"."email_log"("id") ON DELETE cascade ON UPDATE no action;
    END IF;
  END $$;
  CREATE INDEX IF NOT EXISTS "payload_locked_documents_rels_email_log_id_idx" ON "payload_locked_documents_rels" USING btree ("email_log_id");`);
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT IF EXISTS "payload_locked_documents_rels_email_log_fk";
  DROP INDEX IF EXISTS "payload_locked_documents_rels_email_log_id_idx";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN IF EXISTS "email_log_id";
  DROP TABLE IF EXISTS "email_log" CASCADE;
  DROP TYPE IF EXISTS "public"."enum_email_log_type";
  DROP TYPE IF EXISTS "public"."enum_email_log_status";`);
}
