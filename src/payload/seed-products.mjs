// Idempotently seeds the launch catalogue into Payload from the SinaLite
// snapshot (`src/data/sinalite-catalog.json`).
//
// Registered as a Payload bin script (`payload seed-products`) via the `bin`
// array in `payload.config.ts`, like `create-first-user`. It works through
// Payload's local API with an explicit `overrideAccess: true` (the local API
// already overrides access by default, but being explicit matches the
// `create-first-user` convention and documents intent).
//
// Re-running is safe: categories and products are matched by their unique
// `slug` and updated in place rather than duplicated.
//
// Run it with:
//   DATABASE_URI=... PAYLOAD_SECRET=... npx payload seed-products
import { readFileSync } from "node:fs";
import { getPayload } from "payload";

const SNAPSHOT_PATH = new URL("../data/sinalite-catalog.json", import.meta.url);

/** SinaLite group key -> storefront label. */
const GROUP_LABELS = {
  size: "Size",
  qty: "Quantity",
  Stock: "Sides",
  Coating: "Coating",
  Turnaround: "Turnaround",
  "Round Corners": "Round Corners",
  "Rounded Corners": "Round Corners",
  Bundling: "Bundling",
  Scoring: "Scoring",
  "Fold Type": "Fold Type",
  "Do you have a folding sample?": "Folding Sample",
  Grommets: "Grommets",
  Hemming: "Hemming",
  "H-Stand Compatible": "H-Stand Compatible",
  "Need H Stand": "H-Stand Included",
  Parts: "Parts",
  "Variable Numbering": "Numbering",
  "Includes Metal Stand": "Includes Stand",
};

/** Category slug -> storefront name for the `product-categories` rows. */
const CATEGORY_NAMES = {
  "business-cards": "Business Cards",
  postcards: "Postcards",
  flyers: "Flyers",
  brochures: "Brochures",
  "real-estate-signs": "Real Estate Signs",
  "banners-signage": "Banners & Signage",
  "ncr-forms": "NCR Forms",
};

function loadSnapshot() {
  try {
    return JSON.parse(readFileSync(SNAPSHOT_PATH, "utf8"));
  } catch (err) {
    throw new Error(
      `Could not read the SinaLite snapshot at ${SNAPSHOT_PATH}. ` +
        `Run \`node scripts/sync-sinalite-catalog.mjs\` first. (${err.message})`
    );
  }
}

function mapVariant(variantRef, sinaLiteProducts) {
  const sku = sinaLiteProducts[String(variantRef.sinaLiteProductId)];
  if (!sku) {
    throw new Error(
      `Snapshot is missing SinaLite SKU ${variantRef.sinaLiteProductId} referenced by a product variant.`
    );
  }
  return {
    name: variantRef.name,
    sinaLiteProductId: String(sku.id),
    basePrice: sku.basePrice ?? undefined,
    minQuantity: sku.minQty ?? undefined,
    maxQuantity: sku.maxQty ?? undefined,
    optionGroups: (sku.optionGroups ?? []).map((group) => ({
      group: group.group,
      label: GROUP_LABELS[group.group] ?? group.group,
      values: (group.options ?? []).map((option) => ({
        optionId: option.id,
        value: option.name,
      })),
    })),
  };
}

function numericValues(items, key) {
  return items
    .map((item) => item[key])
    .filter((n) => typeof n === "number" && Number.isFinite(n));
}

function minOf(numbers) {
  return numbers.length > 0 ? Math.min(...numbers) : undefined;
}

function maxOf(numbers) {
  return numbers.length > 0 ? Math.max(...numbers) : undefined;
}

function collectTurnaround(variants) {
  const values = new Set();
  for (const variant of variants) {
    for (const group of variant.optionGroups ?? []) {
      if (group.group !== "Turnaround") continue;
      for (const value of group.values ?? []) {
        values.add(value.value);
      }
    }
  }
  return [...values];
}

function aggregateProduct(variants) {
  return {
    sinaLiteBasePrice: minOf(numericValues(variants, "basePrice")),
    minQuantity: minOf(numericValues(variants, "minQuantity")),
    maxQuantity: maxOf(numericValues(variants, "maxQuantity")),
    turnaroundOptions: collectTurnaround(variants).map((value) => ({ value })),
  };
}

/** @param {import("payload").SanitizedConfig} config */
export async function script(config) {
  const payload = await getPayload({ config });

  try {
    const snapshot = loadSnapshot();
    const { sinaLiteProducts, products } = snapshot;
    if (!(sinaLiteProducts && Array.isArray(products))) {
      throw new Error("Snapshot is missing `sinaLiteProducts` or `products`.");
    }

    let categoryRows = 0;
    let productRows = 0;
    let updated = 0;
    let created = 0;

    for (const product of products) {
      // 1. Find or create the category row.
      const categoryName =
        CATEGORY_NAMES[product.category] ?? product.name ?? product.category;
      const { docs: existingCategories } = await payload.find({
        collection: "product-categories",
        where: { slug: { equals: product.category } },
        limit: 1,
        depth: 0,
        overrideAccess: true,
      });
      let categoryId;
      if (existingCategories?.[0]) {
        categoryId = existingCategories[0].id;
      } else {
        const category = await payload.create({
          collection: "product-categories",
          overrideAccess: true,
          data: { name: categoryName, slug: product.category },
        });
        categoryId = category.id;
        categoryRows += 1;
      }

      // 2. Build the product document from the snapshot.
      const variants = product.variants.map((variant) =>
        mapVariant(variant, sinaLiteProducts)
      );
      const aggregates = aggregateProduct(variants);

      const data = {
        name: product.name,
        slug: product.slug,
        category: categoryId,
        sinaLiteBasePrice: aggregates.sinaLiteBasePrice,
        minQuantity: aggregates.minQuantity,
        maxQuantity: aggregates.maxQuantity,
        turnaroundOptions: aggregates.turnaroundOptions,
        variants,
      };

      // 3. Upsert by unique slug (idempotent).
      const { docs: existingProducts } = await payload.find({
        collection: "products",
        where: { slug: { equals: product.slug } },
        limit: 1,
        depth: 0,
        overrideAccess: true,
      });

      if (existingProducts?.[0]) {
        await payload.update({
          collection: "products",
          id: existingProducts[0].id,
          overrideAccess: true,
          data,
        });
        updated += 1;
      } else {
        await payload.create({
          collection: "products",
          overrideAccess: true,
          data: { ...data, active: true },
        });
        created += 1;
      }
      productRows += 1;
    }

    process.stdout.write(
      `Seed complete: ${productRows} products (${created} created, ${updated} updated), ` +
        `${categoryRows} categories created.\n`
    );
  } finally {
    await payload.destroy();
  }
}
