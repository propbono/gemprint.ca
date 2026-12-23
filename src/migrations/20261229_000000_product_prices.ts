import { MigrateDownArgs, MigrateUpArgs, sql } from "@payloadcms/db-postgres";

/**
 * Price catalogue foundation: adds the `product_prices` collection (one row per
 * product × SinaLite option key, unique on (product_id, key)) and the refresh
 * settings/columns on the `pricing` global (`price_refresh_days`,
 * `last_price_refresh_at`, `last_price_refresh_summary`, `price_refresh_cursor`).
 *
 * Additive and idempotent — every statement is guarded (IF NOT EXISTS / DO
 * blocks) so re-running, including the concurrent-deploy retry in
 * `scripts/db-setup.mjs`, is safe.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TABLE IF NOT EXISTS "product_prices" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"product_id" integer NOT NULL,
  	"key" varchar NOT NULL,
  	"option_ids" jsonb,
  	"base_price" numeric NOT NULL,
  	"price_override" numeric,
  	"manually_edited" boolean DEFAULT false,
  	"fetched_at" timestamp(3) with time zone,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	CONSTRAINT "product_prices_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action
  );

  CREATE INDEX IF NOT EXISTS "product_prices_product_id_idx" ON "product_prices" USING btree ("product_id");
  CREATE INDEX IF NOT EXISTS "product_prices_key_idx" ON "product_prices" USING btree ("key");
  CREATE UNIQUE INDEX IF NOT EXISTS "product_prices_product_key_unique_idx" ON "product_prices" USING btree ("product_id", "key");
  CREATE INDEX IF NOT EXISTS "product_prices_updated_at_idx" ON "product_prices" USING btree ("updated_at");
  CREATE INDEX IF NOT EXISTS "product_prices_created_at_idx" ON "product_prices" USING btree ("created_at");

  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN IF NOT EXISTS "product_prices_id" integer;
  DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payload_locked_documents_rels_product_prices_fk') THEN
      ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_product_prices_fk" FOREIGN KEY ("product_prices_id") REFERENCES "public"."product_prices"("id") ON DELETE cascade ON UPDATE no action;
    END IF;
  END $$;
  CREATE INDEX IF NOT EXISTS "payload_locked_documents_rels_product_prices_id_idx" ON "payload_locked_documents_rels" USING btree ("product_prices_id");

  DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'enum_pricing_price_refresh_days') THEN
      CREATE TYPE "public"."enum_pricing_price_refresh_days" AS ENUM('1', '3', '7');
    END IF;
  END $$;

  ALTER TABLE "pricing" ADD COLUMN IF NOT EXISTS "price_refresh_days" "enum_pricing_price_refresh_days" DEFAULT '1' NOT NULL;
  ALTER TABLE "pricing" ADD COLUMN IF NOT EXISTS "last_price_refresh_at" timestamp(3) with time zone;
  ALTER TABLE "pricing" ADD COLUMN IF NOT EXISTS "last_price_refresh_summary" varchar;
  ALTER TABLE "pricing" ADD COLUMN IF NOT EXISTS "price_refresh_cursor" varchar;`);
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "pricing" DROP COLUMN IF EXISTS "price_refresh_cursor";
  ALTER TABLE "pricing" DROP COLUMN IF EXISTS "last_price_refresh_summary";
  ALTER TABLE "pricing" DROP COLUMN IF EXISTS "last_price_refresh_at";
  ALTER TABLE "pricing" DROP COLUMN IF EXISTS "price_refresh_days";
  DROP TYPE IF EXISTS "public"."enum_pricing_price_refresh_days";

  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT IF EXISTS "payload_locked_documents_rels_product_prices_fk";
  DROP INDEX IF EXISTS "payload_locked_documents_rels_product_prices_id_idx";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN IF EXISTS "product_prices_id";

  DROP TABLE IF EXISTS "product_prices" CASCADE;`);
}
