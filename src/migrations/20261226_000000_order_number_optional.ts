import { MigrateDownArgs, MigrateUpArgs, sql } from "@payloadcms/db-postgres";

/**
 * Makes `orders.order_number` nullable so the Payload admin form can be
 * submitted with a blank `orderNumber` on create (the `beforeValidate` hook
 * fills the next `GEM-####` before field validation). The unique index is
 * untouched and still enforces the single-series concurrency guard.
 *
 * `DROP NOT NULL`/`SET NOT NULL` are naturally idempotent — re-running either
 * statement is a no-op.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "orders" ALTER COLUMN "order_number" DROP NOT NULL;`);
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "orders" ALTER COLUMN "order_number" SET NOT NULL;`);
}
