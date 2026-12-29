import { MigrateDownArgs, MigrateUpArgs, sql } from "@payloadcms/db-postgres";

/**
 * Order-level discount: adds the operator-editable `discountType`
 * (none | amount | percent), `discountValue` and the admin-only
 * `discountReason` on `orders`, plus the derived `totals.discount` amount
 * (`totals_discount`) recomputed by the pricing hook on save.
 *
 * Additive and idempotent — every statement is guarded (IF NOT EXISTS) and the
 * backfill only touches NULLs, so re-running (including the concurrent-deploy
 * retry in `scripts/db-setup.mjs`) is safe. Existing orders default to `none`
 * with a zero discount.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "discount_type" varchar DEFAULT 'none';
  ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "discount_value" numeric;
  ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "discount_reason" varchar;
  ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "totals_discount" numeric;

  UPDATE "orders" SET "discount_type" = 'none' WHERE "discount_type" IS NULL;`);
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "orders" DROP COLUMN IF EXISTS "totals_discount";
  ALTER TABLE "orders" DROP COLUMN IF EXISTS "discount_reason";
  ALTER TABLE "orders" DROP COLUMN IF EXISTS "discount_value";
  ALTER TABLE "orders" DROP COLUMN IF EXISTS "discount_type";`);
}
