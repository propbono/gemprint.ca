import { MigrateDownArgs, MigrateUpArgs, sql } from "@payloadcms/db-postgres";

/**
 * Aligns the Postgres column default for `wave_settings.send_email` with the
 * Payload field default (now `false`, Wave does not email invoices by
 * default). `ALTER COLUMN ... SET DEFAULT` is idempotent — re-running it is a
 * no-op.
 *
 * Deliberately does NOT update existing rows: a `send_email = true` value that
 * was already persisted under the old default is indistinguishable from an
 * operator's explicit opt-in, so it is left untouched and must be unchecked
 * manually in the admin if it should be off. The `maybeSendInvoiceEmail`
 * guard (`sendEmail === true`) is unchanged.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "wave_settings" ALTER COLUMN "send_email" SET DEFAULT false;`);
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "wave_settings" ALTER COLUMN "send_email" SET DEFAULT true;`);
}
