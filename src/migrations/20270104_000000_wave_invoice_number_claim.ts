import { MigrateDownArgs, MigrateUpArgs, sql } from "@payloadcms/db-postgres";

/**
 * Cross-order invoice-number reservation: adds `wave_invoice_number_claim` on
 * `orders`, a nullable unique column that holds the GEM-Invoice-#### number
 * while an invoice creation is in flight. The unique index is the shared
 * reservation boundary across orders (a second order reserving the same
 * number fails and retries with the next number), with Wave's duplicate-number
 * rejection kept only as a backstop.
 *
 * Additive and idempotent — every statement is guarded (IF NOT EXISTS) so
 * re-running, including the concurrent-deploy retry in
 * `scripts/db-setup.mjs`, is safe.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "wave_invoice_number_claim" varchar;
  CREATE UNIQUE INDEX IF NOT EXISTS "orders_wave_invoice_number_claim_idx" ON "orders" USING btree ("wave_invoice_number_claim");`);
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP INDEX IF EXISTS "orders_wave_invoice_number_claim_idx";
  ALTER TABLE "orders" DROP COLUMN IF EXISTS "wave_invoice_number_claim";`);
}
