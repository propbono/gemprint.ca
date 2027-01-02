import { MigrateDownArgs, MigrateUpArgs, sql } from "@payloadcms/db-postgres";

/**
 * Price-row operator controls + readable admin rows:
 * - adds `product_prices.markup_override` (per-combination markup override)
 * - adds `product_prices.product_name` (product name snapshot for admin search)
 * - backfills `product_name` plus the human-readable `option_labels` /
 *   `display_label` labels for existing rows from each product's optionGroups.
 *
 * Additive and idempotent — column adds are guarded and the backfills only fill
 * missing values, so re-running is safe.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "product_prices" ADD COLUMN IF NOT EXISTS "markup_override" numeric;
  ALTER TABLE "product_prices" ADD COLUMN IF NOT EXISTS "product_name" varchar;
  CREATE INDEX IF NOT EXISTS "product_prices_product_name_idx" ON "product_prices" USING btree ("product_name");

  UPDATE "product_prices" pp
  SET "product_name" = p."name"
  FROM "products" p
  WHERE pp."product_id" = p."id"
    AND (pp."product_name" IS NULL OR BTRIM(pp."product_name") = '');

  UPDATE "product_prices"
  SET "option_ids" = to_jsonb(string_to_array("key", '-')::int[])
  WHERE "option_ids" IS NULL
    AND "key" ~ '^[0-9]+(-[0-9]+)*$';

  UPDATE "product_prices" pp
  SET "option_labels" = sub."option_labels",
      "display_label" = COALESCE(NULLIF(sub."display_label", ''), pp."key")
  FROM (
    SELECT pp2."id",
      jsonb_agg(
        jsonb_build_object(
          'group', og."group",
          'label', COALESCE(NULLIF(BTRIM(og."label"), ''), og."group"),
          'optionId', ov."option_id"::int,
          'value', ov."value"
        )
        ORDER BY og."_order", ov."_order"
      ) AS "option_labels",
      string_agg(
        COALESCE(NULLIF(BTRIM(og."label"), ''), og."group") || ': ' || ov."value",
        ', '
        ORDER BY og."_order", ov."_order"
      ) AS "display_label"
    FROM "product_prices" pp2
    JOIN "products_option_groups" og ON og."_parent_id" = pp2."product_id"
    JOIN "products_option_groups_values" ov ON ov."_parent_id" = og."id"
    WHERE pp2."option_ids" IS NOT NULL
      AND jsonb_typeof(pp2."option_ids") = 'array'
      AND EXISTS (
        SELECT 1
        FROM jsonb_array_elements(pp2."option_ids") e
        WHERE (e #>> '{}') ~ '^[0-9]+$'
          AND (e #>> '{}')::int = ov."option_id"::int
      )
    GROUP BY pp2."id"
  ) sub
  WHERE pp."id" = sub."id"
    AND (
      pp."option_labels" IS NULL
      OR pp."display_label" IS NULL
      OR BTRIM(pp."display_label") = ''
    );

  UPDATE "product_prices"
  SET "display_label" = "key"
  WHERE ("display_label" IS NULL OR BTRIM("display_label") = '')
    AND "key" IS NOT NULL;`);
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP INDEX IF EXISTS "product_prices_product_name_idx";
  ALTER TABLE "product_prices" DROP COLUMN IF EXISTS "product_name";
  ALTER TABLE "product_prices" DROP COLUMN IF EXISTS "markup_override";`);
}
