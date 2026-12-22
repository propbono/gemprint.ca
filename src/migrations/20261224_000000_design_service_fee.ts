import { MigrateDownArgs, MigrateUpArgs, sql } from "@payloadcms/db-postgres";

/**
 * Design-service fee: adds the editable per-category `designFee` (number, CAD)
 * on `product_categories` and the per-item `design_fee` on `orders_items`
 * (the fee that was charged for "Design it for me" on that line — invoiced as
 * a separate "Design service" line).
 *
 * Additive and idempotent — every statement is guarded (IF NOT EXISTS / the
 * backfill only touches NULLs) so re-running, including the concurrent-deploy
 * retry in `scripts/db-setup.mjs`, is safe.
 *
 * The backfill prices the launch categories with the standard table
 * (business cards $25; flyers and signs $40; everything else $49) so existing
 * databases that are not re-seeded carry the right fee immediately. Operators
 * can edit the fee per category in admin afterwards.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "product_categories" ADD COLUMN IF NOT EXISTS "design_fee" numeric;
  ALTER TABLE "orders_items" ADD COLUMN IF NOT EXISTS "design_fee" numeric;

  UPDATE "product_categories" SET "design_fee" = 25
  WHERE "slug" = 'business-cards' AND "design_fee" IS NULL;

  UPDATE "product_categories" SET "design_fee" = 40
  WHERE "slug" IN ('flyers', 'real-estate-signs', 'banners-signage')
    AND "design_fee" IS NULL;

  UPDATE "product_categories" SET "design_fee" = 49
  WHERE "slug" NOT IN ('business-cards', 'flyers', 'real-estate-signs', 'banners-signage')
    AND "design_fee" IS NULL;`);
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "orders_items" DROP COLUMN IF EXISTS "design_fee";
  ALTER TABLE "product_categories" DROP COLUMN IF EXISTS "design_fee";`);
}
