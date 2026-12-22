import { MigrateDownArgs, MigrateUpArgs, sql } from '@payloadcms/db-postgres'

/**
 * Adds the DB-backed `pending_uploads` table backing the cross-instance
 * pending-upload quota + sweep (see `src/collections/PendingUploads.ts` and
 * `src/lib/upload-pending.ts`).
 */
export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_pending_uploads_status" AS ENUM('pending', 'ready');
  CREATE TABLE "pending_uploads" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"storage_key" varchar NOT NULL,
  	"client_key" varchar NOT NULL,
  	"expires_at" timestamp(3) with time zone NOT NULL,
  	"status" "enum_pending_uploads_status" DEFAULT 'pending' NOT NULL,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "pending_uploads_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_pending_uploads_fk" FOREIGN KEY ("pending_uploads_id") REFERENCES "public"."pending_uploads"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "pending_uploads_client_key_idx" ON "pending_uploads" USING btree ("client_key");
  CREATE INDEX "pending_uploads_expires_at_idx" ON "pending_uploads" USING btree ("expires_at");
  CREATE INDEX "pending_uploads_updated_at_idx" ON "pending_uploads" USING btree ("updated_at");
  CREATE INDEX "pending_uploads_created_at_idx" ON "pending_uploads" USING btree ("created_at");
  CREATE UNIQUE INDEX "pending_uploads_storage_key_idx" ON "pending_uploads" USING btree ("storage_key");
  CREATE INDEX "payload_locked_documents_rels_pending_uploads_id_idx" ON "payload_locked_documents_rels" USING btree ("pending_uploads_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_pending_uploads_fk";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "pending_uploads_id";
  DROP TABLE "pending_uploads" CASCADE;
  DROP TYPE "public"."enum_pending_uploads_status";`)
}
