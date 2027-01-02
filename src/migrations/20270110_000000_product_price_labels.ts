import { MigrateDownArgs, MigrateUpArgs, sql } from "@payloadcms/db-postgres";

/**
 * Price row labels: adds the additive `option_labels` (jsonb) and
 * `display_label` (varchar) columns to `product_prices` so stored rows carry
 * human-readable option labels. Existing rows stay valid with NULLs.
 *
 * Additive and idempotent — every statement is guarded (IF NOT EXISTS) so
 * re-running, including the concurrent-deploy retry in
 * `scripts/db-setup.mjs`, is safe.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "product_prices" ADD COLUMN IF NOT EXISTS "option_labels" jsonb;
  ALTER TABLE "product_prices" ADD COLUMN IF NOT EXISTS "display_label" varchar;`);
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "product_prices" DROP COLUMN IF EXISTS "display_label";
  ALTER TABLE "product_prices" DROP COLUMN IF EXISTS "option_labels";`);
}
