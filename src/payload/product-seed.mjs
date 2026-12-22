// Shared catalogue seed logic for the SinaLite snapshot
// (`src/data/sinalite-catalog.json`).
//
// Two callers share this module:
//   - `npm run seed:products` (`src/payload/seed-products.mjs`): the deliberate
//     manual full sync. Categories/products are matched by their unique `slug`
//     and existing rows are updated in place ("upsert").
//   - `npm run db:setup` (`src/payload/bootstrap-seed.mjs`, invoked from
//     `scripts/db-setup.mjs` during the build): the bootstrap seed. It runs
//     only when the catalogue is empty, then creates every snapshot row
//     ("create-missing"), so a deploy never overwrites operator edits
//     (markups, titles, descriptions, images) or resurrects rows an operator
//     deleted in admin.
//
// One `products` row is created per SinaLite SKU (one substrate/finish), so
// each finish gets its own URL (`slug` derived from the SKU name). The SKU's
// option groups (size, quantity price-breaks, sides, coating, turnaround, …)
// are stored on the product directly.
import { readFileSync } from "node:fs";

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

/**
 * Category slug -> flat design-service fee (CAD) for the launch categories.
 * Matches the captain's standard table: business cards $25, flyers and signs
 * $40, everything else $49. Editable per category in admin afterwards
 * (`product-categories.designFee`).
 */
const CATEGORY_DESIGN_FEES = {
  "business-cards": 25,
  flyers: 40,
  "real-estate-signs": 40,
  "banners-signage": 40,
};
const DEFAULT_DESIGN_FEE = 49;

/** Seeded design fee (CAD) for a category slug; anything not in the table is $49. */
export function seedDesignFeeFor(categorySlug) {
  return CATEGORY_DESIGN_FEES[categorySlug] ?? DEFAULT_DESIGN_FEE;
}

/** Category slug -> kit photography (reads `src/lib/product-images.data.json`). */
const PRODUCT_IMAGES_PATH = new URL(
  "../lib/product-images.data.json",
  import.meta.url
);
const PRODUCT_IMAGES_DATA = JSON.parse(
  readFileSync(PRODUCT_IMAGES_PATH, "utf8")
);

/** Category slug -> primary kit image (first gallery entry). */
const CATEGORY_IMAGES = Object.fromEntries(
  Object.entries(PRODUCT_IMAGES_DATA.categories).map(([category, images]) => [
    category,
    images[0],
  ])
);

/** Product slug -> primary kit image for products with dedicated photography. */
const PRODUCT_IMAGES = Object.fromEntries(
  Object.entries(PRODUCT_IMAGES_DATA.products).map(([slug, images]) => [
    slug,
    images[0],
  ])
);

/** Kit image for a product: its own photo wins over the category photo. */
export function seedImageFor(categorySlug, productSlug) {
  return (
    PRODUCT_IMAGES[productSlug] ?? CATEGORY_IMAGES[categorySlug] ?? undefined
  );
}

const EXISTING_CHUNK_SIZE = 100;

export function loadSnapshot() {
  try {
    return JSON.parse(readFileSync(SNAPSHOT_PATH, "utf8"));
  } catch (err) {
    throw new Error(
      `Could not read the SinaLite snapshot at ${SNAPSHOT_PATH}. ` +
        `Run \`node scripts/sync-sinalite-catalog.mjs\` first. (${err.message})`
    );
  }
}

export function slugify(value) {
  return String(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function mapSku(sku) {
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

/**
 * Pure helper: which desired slugs are missing from the existing set,
 * preserving order and dropping duplicates.
 */
export function missingSlugs(desiredSlugs, existingSlugs) {
  const existing = new Set(existingSlugs ?? []);
  const seen = new Set();
  const missing = [];
  for (const slug of desiredSlugs ?? []) {
    if (existing.has(slug) || seen.has(slug)) continue;
    seen.add(slug);
    missing.push(slug);
  }
  return missing;
}

/**
 * Pure helper: turn the snapshot into the categories and products to seed,
 * independent of any database ids.
 */
export function buildSeedPlan(snapshot) {
  const { sinaLiteProducts, products } = snapshot ?? {};
  if (!(sinaLiteProducts && Array.isArray(products))) {
    throw new Error("Snapshot is missing `sinaLiteProducts` or `products`.");
  }

  const categories = [];
  const seenCategories = new Set();
  const productPlan = [];

  for (const group of products) {
    if (!seenCategories.has(group.category)) {
      seenCategories.add(group.category);
      categories.push({
        slug: group.category,
        name: CATEGORY_NAMES[group.category] ?? group.name ?? group.category,
        designFee: seedDesignFeeFor(group.category),
      });
    }

    for (const variant of group.variants ?? []) {
      const sku = sinaLiteProducts[String(variant.sinaLiteProductId)];
      if (!sku) {
        throw new Error(
          `Snapshot is missing SinaLite SKU ${variant.sinaLiteProductId} referenced by a product variant.`
        );
      }
      const mapped = mapSku(sku);
      const slug = slugify(mapped.name);
      productPlan.push({
        slug,
        categorySlug: group.category,
        data: {
          name: mapped.name,
          slug,
          sinaLiteProductId: mapped.sinaLiteProductId,
          basePrice: mapped.basePrice,
          minQuantity: mapped.minQuantity,
          maxQuantity: mapped.maxQuantity,
          optionGroups: mapped.optionGroups,
          image: seedImageFor(group.category, slug),
          active: true,
        },
      });
    }
  }

  return { categories, products: productPlan };
}

async function findExistingIds(payload, collection, slugs, req) {
  const ids = new Map();
  const unique = [...new Set(slugs ?? [])];
  for (let i = 0; i < unique.length; i += EXISTING_CHUNK_SIZE) {
    const chunk = unique.slice(i, i + EXISTING_CHUNK_SIZE);
    const { docs } = await payload.find({
      collection,
      where: { slug: { in: chunk } },
      limit: chunk.length,
      depth: 0,
      overrideAccess: true,
      req,
    });
    for (const doc of docs ?? []) ids.set(doc.slug, doc.id);
  }
  return ids;
}

async function ensureCategories(
  payload,
  plan,
  existingIds,
  toCreate,
  { mode },
  stats,
  req
) {
  const ids = new Map(existingIds);
  for (const category of plan.categories) {
    if (ids.has(category.slug)) {
      // Manual full sync (`upsert`) refreshes the seeded design fee on existing
      // categories; the build-time bootstrap seed never overwrites admin edits.
      if (mode === "upsert") {
        await payload.update({
          collection: "product-categories",
          id: ids.get(category.slug),
          overrideAccess: true,
          data: { designFee: category.designFee },
          req,
        });
        stats.categoriesUpdated += 1;
      } else {
        stats.categoriesSkipped += 1;
      }
      continue;
    }
    if (!toCreate.has(category.slug)) {
      stats.categoriesSkipped += 1;
      continue;
    }
    const created = await payload.create({
      collection: "product-categories",
      overrideAccess: true,
      data: {
        name: category.name,
        slug: category.slug,
        designFee: category.designFee,
      },
      req,
    });
    ids.set(category.slug, created.id);
    stats.categoriesCreated += 1;
  }
  return ids;
}

async function writeProducts(
  payload,
  plan,
  categoryIds,
  existingIds,
  { mode, toCreate },
  stats,
  req
) {
  const ids = new Map(existingIds);
  for (const entry of plan.products) {
    const existingId = ids.get(entry.slug);
    const data = {
      ...entry.data,
      category: categoryIds.get(entry.categorySlug),
    };

    if (existingId) {
      if (mode === "create-missing") {
        stats.productsSkipped += 1;
        continue;
      }
      await payload.update({
        collection: "products",
        id: existingId,
        overrideAccess: true,
        data,
        req,
      });
      stats.productsUpdated += 1;
      continue;
    }

    if (!toCreate.has(entry.slug)) {
      stats.productsSkipped += 1;
      continue;
    }

    const created = await payload.create({
      collection: "products",
      overrideAccess: true,
      data,
      req,
    });
    ids.set(entry.slug, created.id);
    stats.productsCreated += 1;
  }
}

async function catalogueHasProducts(payload) {
  const { docs } = await payload.find({
    collection: "products",
    limit: 1,
    depth: 0,
    overrideAccess: true,
  });
  return (docs ?? []).length > 0;
}

async function beginBootstrapTransaction(payload) {
  if (
    typeof payload.db?.beginTransaction !== "function" ||
    typeof payload.db?.commitTransaction !== "function" ||
    typeof payload.db?.rollbackTransaction !== "function"
  ) {
    throw new Error(
      "create-missing seed requires database transaction support for an all-or-nothing bootstrap."
    );
  }
  return payload.db.beginTransaction();
}

function toCreateSlugs(mode, desiredSlugs, existingSlugs) {
  return mode === "create-missing"
    ? missingSlugs(desiredSlugs, existingSlugs)
    : desiredSlugs;
}

/**
 * Seed the catalogue from the snapshot through Payload's local API.
 *
 * `mode: "upsert"` updates existing categories/products in place (manual
 * `seed:products` full sync). `mode: "create-missing"` runs only when the
 * catalogue is empty and then inserts every snapshot row, leaving an existing
 * catalogue untouched.
 */
export async function runProductSeed(payload, options = {}) {
  const mode = options.mode === "create-missing" ? "create-missing" : "upsert";
  const snapshot = options.snapshot ?? loadSnapshot();
  const plan = buildSeedPlan(snapshot);

  const stats = {
    mode,
    skipped: false,
    categoriesCreated: 0,
    categoriesUpdated: 0,
    categoriesSkipped: 0,
    productsCreated: 0,
    productsUpdated: 0,
    productsSkipped: 0,
  };

  if (mode === "create-missing" && (await catalogueHasProducts(payload))) {
    return {
      ...stats,
      skipped: true,
      categoriesSkipped: plan.categories.length,
      productsSkipped: plan.products.length,
    };
  }

  const transactionID =
    mode === "create-missing" ? await beginBootstrapTransaction(payload) : null;
  const req = transactionID ? { transactionID } : undefined;

  try {
    const existingCategories = await findExistingIds(
      payload,
      "product-categories",
      plan.categories.map((category) => category.slug),
      req
    );
    const existingProducts = await findExistingIds(
      payload,
      "products",
      plan.products.map((product) => product.slug),
      req
    );

    const categorySlugs = plan.categories.map((category) => category.slug);
    const productSlugs = plan.products.map((product) => product.slug);
    const toCreateCategories = toCreateSlugs(
      mode,
      categorySlugs,
      existingCategories.keys()
    );
    const toCreateProducts = toCreateSlugs(
      mode,
      productSlugs,
      existingProducts.keys()
    );

    const categoryIds = await ensureCategories(
      payload,
      plan,
      existingCategories,
      new Set(toCreateCategories),
      { mode },
      stats,
      req
    );
    await writeProducts(
      payload,
      plan,
      categoryIds,
      existingProducts,
      { mode, toCreate: new Set(toCreateProducts) },
      stats,
      req
    );

    if (transactionID) {
      await payload.db.commitTransaction(transactionID);
    }
  } catch (err) {
    if (transactionID) {
      await payload.db.rollbackTransaction(transactionID).catch(() => {});
    }
    throw err;
  }

  return stats;
}
