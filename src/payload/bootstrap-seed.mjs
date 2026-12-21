// Non-destructive bootstrap seed for build/deploy.
//
// Runs only when the catalogue is empty (no `products` rows) and then creates
// every `product-categories` / `products` row from the SinaLite snapshot. It
// never overwrites existing rows or resurrects rows an operator deleted in
// admin, so a deploy cannot clobber operator edits (markups, titles,
// descriptions, images). The deliberate full upsert stays available as
// `npm run seed:products`.
//
// Registered as a Payload bin script (`payload bootstrap-seed`) via the `bin`
// array in `payload.config.ts` and invoked by `scripts/db-setup.mjs` during the
// build (`npm run build`), gated on `DATABASE_URI`.
import { getPayload } from "payload";
import { runProductSeed } from "./product-seed.mjs";

/** @param {import("payload").SanitizedConfig} config */
export async function script(config) {
  let payload;
  let failed = false;
  try {
    payload = await getPayload({ config });
    const stats = await runProductSeed(payload, { mode: "create-missing" });
    if (stats.skipped) {
      process.stdout.write(
        "Bootstrap seed skipped: catalogue already has products.\n"
      );
    } else {
      process.stdout.write(
        `Bootstrap seed complete: ${stats.productsCreated} products created, ` +
          `${stats.productsSkipped} skipped, ` +
          `${stats.categoriesCreated} categories created, ` +
          `${stats.categoriesSkipped} skipped.\n`
      );
    }
  } catch (err) {
    failed = true;
    process.stderr.write(
      `Bootstrap seed failed: ${err instanceof Error ? err.message : String(err)}\n`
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
