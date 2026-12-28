import { MigrateDownArgs, MigrateUpArgs, sql } from "@payloadcms/db-postgres";

/**
 * Customer email verification: adds the `email_verified` flag plus the
 * single-use verification token (SHA-256 hash) and its expiry on `customers`.
 *
 * `email_verified` defaults to `true`, which backfills every pre-existing row
 * (and any operator-created customer) as verified when the column is added —
 * so customers created before this change are never locked out. Only the
 * storefront self-signup action writes `emailVerified: false` explicitly.
 *
 * Additive and idempotent — every statement is guarded (IF NOT EXISTS) so
 * re-running, including the concurrent-deploy retry in `scripts/db-setup.mjs`,
 * is safe.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "customers" ADD COLUMN IF NOT EXISTS "email_verified" boolean NOT NULL DEFAULT true;
  ALTER TABLE "customers" ADD COLUMN IF NOT EXISTS "email_verification_token" varchar;
  ALTER TABLE "customers" ADD COLUMN IF NOT EXISTS "email_verification_expiration" timestamp(3) with time zone;
  CREATE INDEX IF NOT EXISTS "customers_email_verified_idx" ON "customers" USING btree ("email_verified");`);
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP INDEX IF EXISTS "customers_email_verified_idx";
  ALTER TABLE "customers" DROP COLUMN IF EXISTS "email_verification_expiration";
  ALTER TABLE "customers" DROP COLUMN IF EXISTS "email_verification_token";
  ALTER TABLE "customers" DROP COLUMN IF EXISTS "email_verified";`);
}
