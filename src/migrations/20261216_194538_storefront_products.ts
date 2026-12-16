import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TABLE "products_turnaround_options" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"value" varchar NOT NULL
  );
  
  CREATE TABLE "products_variants_option_groups_values" (
  	"_order" integer NOT NULL,
  	"_parent_id" varchar NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"option_id" numeric NOT NULL,
  	"value" varchar NOT NULL
  );
  
  CREATE TABLE "products_variants_option_groups" (
  	"_order" integer NOT NULL,
  	"_parent_id" varchar NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"group" varchar NOT NULL,
  	"label" varchar
  );
  
  CREATE TABLE "products_variants" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"name" varchar NOT NULL,
  	"sina_lite_product_id" varchar NOT NULL,
  	"base_price" numeric,
  	"min_quantity" numeric,
  	"max_quantity" numeric
  );
  
  DROP TABLE "products_options_values" CASCADE;
  DROP TABLE "products_options" CASCADE;
  ALTER TABLE "products" ADD COLUMN "min_quantity" numeric;
  ALTER TABLE "products" ADD COLUMN "max_quantity" numeric;
  ALTER TABLE "products_turnaround_options" ADD CONSTRAINT "products_turnaround_options_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "products_variants_option_groups_values" ADD CONSTRAINT "products_variants_option_groups_values_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."products_variants_option_groups"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "products_variants_option_groups" ADD CONSTRAINT "products_variants_option_groups_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."products_variants"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "products_variants" ADD CONSTRAINT "products_variants_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "products_turnaround_options_order_idx" ON "products_turnaround_options" USING btree ("_order");
  CREATE INDEX "products_turnaround_options_parent_id_idx" ON "products_turnaround_options" USING btree ("_parent_id");
  CREATE INDEX "products_variants_option_groups_values_order_idx" ON "products_variants_option_groups_values" USING btree ("_order");
  CREATE INDEX "products_variants_option_groups_values_parent_id_idx" ON "products_variants_option_groups_values" USING btree ("_parent_id");
  CREATE INDEX "products_variants_option_groups_order_idx" ON "products_variants_option_groups" USING btree ("_order");
  CREATE INDEX "products_variants_option_groups_parent_id_idx" ON "products_variants_option_groups" USING btree ("_parent_id");
  CREATE INDEX "products_variants_order_idx" ON "products_variants" USING btree ("_order");
  CREATE INDEX "products_variants_parent_id_idx" ON "products_variants" USING btree ("_parent_id");
  ALTER TABLE "products" DROP COLUMN "sina_lite_product_id";`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   CREATE TABLE "products_options_values" (
  	"_order" integer NOT NULL,
  	"_parent_id" varchar NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"value" varchar
  );
  
  CREATE TABLE "products_options" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"name" varchar NOT NULL
  );
  
  DROP TABLE "products_turnaround_options" CASCADE;
  DROP TABLE "products_variants_option_groups_values" CASCADE;
  DROP TABLE "products_variants_option_groups" CASCADE;
  DROP TABLE "products_variants" CASCADE;
  ALTER TABLE "products" ADD COLUMN "sina_lite_product_id" varchar;
  ALTER TABLE "products_options_values" ADD CONSTRAINT "products_options_values_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."products_options"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "products_options" ADD CONSTRAINT "products_options_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "products_options_values_order_idx" ON "products_options_values" USING btree ("_order");
  CREATE INDEX "products_options_values_parent_id_idx" ON "products_options_values" USING btree ("_parent_id");
  CREATE INDEX "products_options_order_idx" ON "products_options" USING btree ("_order");
  CREATE INDEX "products_options_parent_id_idx" ON "products_options" USING btree ("_parent_id");
  ALTER TABLE "products" DROP COLUMN "min_quantity";
  ALTER TABLE "products" DROP COLUMN "max_quantity";`)
}
