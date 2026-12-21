// Non-destructive bootstrap seed for build/deploy.
//
// Creates any `product-categories` / `products` row from the SinaLite snapshot
// whose `slug` does not exist yet, and never overwrites existing rows — so a
// deploy cannot clobber operator edits made in admin (markups, titles,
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
  const payload = await getPayload({ config });

  try {
    const stats = await runProductSeed(payload, { mode: "create-missing" });
    process.stdout.write(
      `Bootstrap seed complete: ${stats.productsCreated} products created, ` +
        `${stats.productsSkipped} skipped, ` +
        `${stats.categoriesCreated} categories created, ` +
        `${stats.categoriesSkipped} skipped.\n`
    );
  } finally {
    await payload.destroy();
  }
}
