import { MigrateDownArgs, MigrateUpArgs, sql } from "@payloadcms/db-postgres";

/**
 * Outside-Ontario flat-rate shipping: adds
 * `pricing.shipping_flat_rate_outside_ontario` (numeric, default 75, NOT NULL)
 * so the existing pricing row picks up the $75 rate, and aligns the
 * `shipping_note` column default with the updated wording.
 *
 * Additive and idempotent — every statement is guarded (IF NOT EXISTS) so
 * re-running, including the concurrent-deploy retry in
 * `scripts/db-setup.mjs`, is safe. Existing rows' `shipping_note` value is
 * untouched (an operator may have edited it).
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "pricing" ADD COLUMN IF NOT EXISTS "shipping_flat_rate_outside_ontario" numeric DEFAULT 75 NOT NULL;
  ALTER TABLE "pricing" ALTER COLUMN "shipping_note" SET DEFAULT 'Flat-rate shipping: Toronto + GTA $20, rest of Ontario $25, outside Ontario $75. Free over $250.';`);
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "pricing" ALTER COLUMN "shipping_note" SET DEFAULT 'Flat-rate shipping: Toronto + GTA $20, rest of Ontario $25. Free over $250.';
  ALTER TABLE "pricing" DROP COLUMN IF EXISTS "shipping_flat_rate_outside_ontario";`);
}
