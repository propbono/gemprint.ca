import { MigrateDownArgs, MigrateUpArgs, sql } from '@payloadcms/db-postgres'

/**
 * Adds the private `claimToken` column to `print_files` (see the collection).
 * The raw ownership token is never stored — only its SHA-256 hash — and the
 * column stays nullable so existing records remain valid until a checkout
 * re-uploads their artwork.
 */
export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "print_files" ADD COLUMN IF NOT EXISTS "claim_token" varchar;`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "print_files" DROP COLUMN IF EXISTS "claim_token";`)
}
