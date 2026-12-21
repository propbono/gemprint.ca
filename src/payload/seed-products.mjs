// Idempotently seeds the launch catalogue into Payload from the SinaLite
// snapshot (`src/data/sinalite-catalog.json`).
//
// This is the manual full sync: categories and products are matched by their
// unique `slug` and updated in place, so it overwrites operator edits in admin
// (markups, titles, descriptions, images). For the non-destructive bootstrap
// seed that runs during the build, see `src/payload/bootstrap-seed.mjs` /
// `npm run db:setup`.
//
// Registered as a Payload bin script (`payload seed-products`) via the `bin`
// array in `payload.config.ts`, like `create-first-user`. It works through
// Payload's local API with an explicit `overrideAccess: true`. The mapping and
// write logic lives in `src/payload/product-seed.mjs` so the manual sync and
// the bootstrap seed share one definition of the catalogue.
//
// Run it with:
//   DATABASE_URI=... PAYLOAD_SECRET=... npx payload seed-products
// (or `npm run seed:products`)
import { getPayload } from "payload";
import { runProductSeed } from "./product-seed.mjs";

/** @param {import("payload").SanitizedConfig} config */
export async function script(config) {
  let payload;
  let failed = false;
  try {
    payload = await getPayload({ config });
    const stats = await runProductSeed(payload, { mode: "upsert" });
    process.stdout.write(
      `Seed complete: ${stats.productsCreated} products created, ` +
        `${stats.productsUpdated} updated, ` +
        `${stats.categoriesCreated} categories created.\n`
    );
  } catch (err) {
    failed = true;
    process.stderr.write(
      `Seed failed: ${err instanceof Error ? err.message : String(err)}\n`
    );
  } finally {
    if (payload) {
      await payload.destroy();
    }
  }

  if (failed) {
    process.exit(1);
  }
}
