import { MigrateDownArgs, MigrateUpArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "print_files" ADD COLUMN "display_name" varchar;
  ALTER TABLE "print_files" ADD COLUMN "storage_provider" varchar;`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "print_files" DROP COLUMN "display_name";
  ALTER TABLE "print_files" DROP COLUMN "storage_provider";`)
}
