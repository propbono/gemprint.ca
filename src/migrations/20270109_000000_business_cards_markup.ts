import { MigrateDownArgs, MigrateUpArgs, sql } from "@payloadcms/db-postgres";

/**
 * Business Cards seeded markup: sets `products.markup = 2` on the existing 18pt
 * business-card products and `2.5` on every other existing business-card product
 * (14pt, 16pt and any future business-card product), so retail becomes
 * `round(basePrice x markup)` instead of the pricing global's `defaultMarkup`
 * (1.6). Matches both the category relation (`product_categories.slug =
 * 'business-cards'`) and the business-cards SinaLite SKU list (2, 7, 9, 10, 15,
 * 16) in case the category relation is missing; the 18pt rows are identified by
 * their slugs (`business-cards-18pt-gloss-lamination`,
 * `business-cards-18pt-matte-silk-lamination`) or SinaLite SKUs 9 and 10.
 * Pairs with the seeded maps in `src/payload/product-seed.mjs` (`SEED_MARKUPS`
 * and `SEED_PRODUCT_MARKUPS`).
 *
 * Pricing applies the markup at read time, so no `product_prices` cache rows
 * need clearing; operator `product_prices.price_override` rows remain
 * authoritative and are never touched here.
 *
 * Idempotent, and guarded for schema differences (missing table/column):
 * re-running, including the concurrent-deploy retry in `scripts/db-setup.mjs`,
 * is safe, and a fresh DB with no rows is a no-op.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   DO $$
   DECLARE
     match_clause text := NULL;
     is_18pt_clause text := 'FALSE';
   BEGIN
     IF to_regclass('public.products') IS NULL THEN
       RETURN;
     END IF;
     IF NOT EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'products' AND column_name = 'markup'
     ) THEN
       RETURN;
     END IF;

     IF to_regclass('public.product_categories') IS NOT NULL AND EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'products' AND column_name = 'category_id'
     ) AND EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'product_categories' AND column_name = 'slug'
     ) THEN
       match_clause := '"category_id" IN (SELECT "id" FROM "product_categories" WHERE "slug" = ''business-cards'')';
     END IF;

     IF EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'products' AND column_name = 'sina_lite_product_id'
     ) THEN
       match_clause := concat_ws(
         ' OR ',
         match_clause,
         '"sina_lite_product_id" IN (''2'', ''7'', ''9'', ''10'', ''15'', ''16'')'
       );
       is_18pt_clause := concat_ws(
         ' OR ',
         is_18pt_clause,
         '"sina_lite_product_id" IN (''9'', ''10'')'
       );
     END IF;

     IF EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'products' AND column_name = 'slug'
     ) THEN
       is_18pt_clause := concat_ws(
         ' OR ',
         is_18pt_clause,
         '"slug" IN (''business-cards-18pt-gloss-lamination'', ''business-cards-18pt-matte-silk-lamination'')'
       );
     END IF;

     EXECUTE format(
       'UPDATE "products" SET "markup" = 2 WHERE "markup" IS DISTINCT FROM 2 AND (%s)',
       is_18pt_clause
     );

     IF match_clause IS NOT NULL THEN
       EXECUTE format(
         'UPDATE "products" SET "markup" = 2.5 WHERE "markup" IS DISTINCT FROM 2.5 AND (%s) AND NOT COALESCE((%s), FALSE)',
         match_clause,
         is_18pt_clause
       );
     END IF;
   END $$;`);
}

/**
 * Revert: clears the seeded markup back to NULL (falls back to the global
 * default markup) on business-card rows that currently carry 2 (18pt) or 2.5
 * (the rest). A 2.5 an operator set by hand after the deploy is
 * indistinguishable from the seeded value, so it is cleared too; any other
 * operator markup is left untouched.
 */
export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DO $$
   DECLARE
     match_clause text := NULL;
     is_18pt_clause text := 'FALSE';
   BEGIN
     IF to_regclass('public.products') IS NULL THEN
       RETURN;
     END IF;
     IF NOT EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'products' AND column_name = 'markup'
     ) THEN
       RETURN;
     END IF;

     IF to_regclass('public.product_categories') IS NOT NULL AND EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'products' AND column_name = 'category_id'
     ) AND EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'product_categories' AND column_name = 'slug'
     ) THEN
       match_clause := '"category_id" IN (SELECT "id" FROM "product_categories" WHERE "slug" = ''business-cards'')';
     END IF;

     IF EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'products' AND column_name = 'sina_lite_product_id'
     ) THEN
       match_clause := concat_ws(
         ' OR ',
         match_clause,
         '"sina_lite_product_id" IN (''2'', ''7'', ''9'', ''10'', ''15'', ''16'')'
       );
       is_18pt_clause := concat_ws(
         ' OR ',
         is_18pt_clause,
         '"sina_lite_product_id" IN (''9'', ''10'')'
       );
     END IF;

     IF EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'products' AND column_name = 'slug'
     ) THEN
       is_18pt_clause := concat_ws(
         ' OR ',
         is_18pt_clause,
         '"slug" IN (''business-cards-18pt-gloss-lamination'', ''business-cards-18pt-matte-silk-lamination'')'
       );
     END IF;

     EXECUTE format(
       'UPDATE "products" SET "markup" = NULL WHERE "markup" = 2 AND (%s)',
       is_18pt_clause
     );

     IF match_clause IS NOT NULL THEN
       EXECUTE format(
         'UPDATE "products" SET "markup" = NULL WHERE "markup" = 2.5 AND (%s) AND NOT COALESCE((%s), FALSE)',
         match_clause,
         is_18pt_clause
       );
     END IF;
   END $$;`);
}
