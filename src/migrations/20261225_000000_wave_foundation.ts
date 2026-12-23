import { MigrateDownArgs, MigrateUpArgs, sql } from "@payloadcms/db-postgres";

/**
 * Wave invoicing foundation: adds the order -> Wave invoice mapping fields
 * (`wave_invoice_id`, `wave_invoice_number`, `wave_invoice_url`,
 * `wave_pdf_url`, `wave_invoiced_at`) and the `wave_settings` global table
 * (operator-visible Wave ids + send/due defaults — no secrets: the API token
 * stays in the WAVE_ACCESS_TOKEN env var).
 *
 * Additive and idempotent — every statement is guarded (IF NOT EXISTS) so
 * re-running, including the concurrent-deploy retry in
 * `scripts/db-setup.mjs`, is safe. No invoice is created in this slice.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TYPE "public"."enum_orders_invoice_status" ADD VALUE IF NOT EXISTS 'SAVED';
  ALTER TYPE "public"."enum_orders_invoice_status" ADD VALUE IF NOT EXISTS 'UNPAID';

  ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "wave_invoice_id" varchar;
  ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "wave_invoice_number" varchar;
  ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "wave_invoice_url" varchar;
  ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "wave_pdf_url" varchar;
  ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "wave_invoiced_at" timestamp(3) with time zone;

  CREATE TABLE IF NOT EXISTS "wave_settings" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"business_id" varchar,
  	"hst_sales_tax_id" varchar,
  	"product_id" varchar,
  	"payment_account_id" varchar,
  	"send_email" boolean DEFAULT true NOT NULL,
  	"due_days" numeric DEFAULT 0 NOT NULL,
  	"updated_at" timestamp(3) with time zone,
  	"created_at" timestamp(3) with time zone
  );`);
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP TABLE IF EXISTS "wave_settings" CASCADE;
  ALTER TABLE "orders" DROP COLUMN IF EXISTS "wave_invoiced_at";
  ALTER TABLE "orders" DROP COLUMN IF EXISTS "wave_pdf_url";
  ALTER TABLE "orders" DROP COLUMN IF EXISTS "wave_invoice_url";
  ALTER TABLE "orders" DROP COLUMN IF EXISTS "wave_invoice_number";
  ALTER TABLE "orders" DROP COLUMN IF EXISTS "wave_invoice_id";`);
}
