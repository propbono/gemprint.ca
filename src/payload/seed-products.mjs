// Idempotently seeds the launch catalogue into Payload from the SinaLite
// snapshot (`src/data/sinalite-catalog.json`).
//
// Registered as a Payload bin script (`payload seed-products`) via the `bin`
// array in `payload.config.ts`, like `create-first-user`. It works through
// Payload's local API with an explicit `overrideAccess: true`.
//
// One `products` row is created per SinaLite SKU (one substrate/finish), so
// each finish gets its own URL (`slug` derived from the SKU name). The SKU's
// option groups (size, quantity price-breaks, sides, coating, turnaround, …)
// are stored on the product directly.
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

/** Category slug -> first placeholder image (operators can replace in admin). */
const CATEGORY_IMAGES = {
  "business-cards": "/images/business-cards/business-cards_1.webp",
  postcards: "/images/postcards/postcards_1.webp",
  flyers: "/images/flyers/flyers_1.webp",
  brochures: "/images/brochures/brochures_1.webp",
  "real-estate-signs": "/images/real-estate-signs/real-estate-signs_1.webp",
  "banners-signage": "/images/banners/banners-and-signage_1.webp",
  "ncr-forms": "/images/ncr-forms/ncr-invoices_1.webp",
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

function slugify(value) {
  return String(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function mapSku(sku) {
  return {
    name: String(sku.name ?? "").trim(),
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

async function ensureCategory(payload, group) {
  const categoryName =
    CATEGORY_NAMES[group.category] ?? group.name ?? group.category;
  const { docs } = await payload.find({
    collection: "product-categories",
    where: { slug: { equals: group.category } },
    limit: 1,
    depth: 0,
    overrideAccess: true,
  });
  if (docs?.[0]) return { id: docs[0].id, created: false };
  const category = await payload.create({
    collection: "product-categories",
    overrideAccess: true,
    data: { name: categoryName, slug: group.category },
  });
  return { id: category.id, created: true };
}

async function upsertProduct(payload, data) {
  const { docs } = await payload.find({
    collection: "products",
    where: { slug: { equals: data.slug } },
    limit: 1,
    depth: 0,
    overrideAccess: true,
  });
  if (docs?.[0]) {
    await payload.update({
      collection: "products",
      id: docs[0].id,
      overrideAccess: true,
      data,
    });
    return "updated";
  }
  await payload.create({
    collection: "products",
    overrideAccess: true,
    data,
  });
  return "created";
}

async function seedSkuProduct(payload, group, variant, sku, categoryId) {
  if (!sku) {
    throw new Error(
      `Snapshot is missing SinaLite SKU ${variant.sinaLiteProductId} referenced by a product variant.`
    );
  }
  const mapped = mapSku(sku);
  return upsertProduct(payload, {
    name: mapped.name,
    slug: slugify(mapped.name),
    category: categoryId,
    sinaLiteProductId: mapped.sinaLiteProductId,
    basePrice: mapped.basePrice,
    minQuantity: mapped.minQuantity,
    maxQuantity: mapped.maxQuantity,
    optionGroups: mapped.optionGroups,
    image: CATEGORY_IMAGES[group.category] ?? undefined,
    active: true,
  });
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
    let created = 0;
    let updated = 0;

    for (const group of products) {
      const category = await ensureCategory(payload, group);
      if (category.created) categoryRows += 1;

      for (const variant of group.variants ?? []) {
        const sku = sinaLiteProducts[String(variant.sinaLiteProductId)];
        const result = await seedSkuProduct(
          payload,
          group,
          variant,
          sku,
          category.id
        );
        if (result === "created") created += 1;
        else updated += 1;
      }
    }

    process.stdout.write(
      `Seed complete: ${created} products created, ${updated} updated, ` +
        `${categoryRows} categories created.\n`
    );
  } finally {
    await payload.destroy();
  }
}
