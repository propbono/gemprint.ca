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
  Stock: "Printed Sides",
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
  "Need H Stand": "Need H Stand",
  Parts: "Parts",
  "Variable Numbering": "Variable Numbering",
  "Includes Metal Stand": "Includes Metal Stand",
  Bindery: "Bindery",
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
  "door-hangers": "Door Hangers",
};

/**
 * Canonical option-group display order per category, from the captain's launch
 * lists. Order = display order. Groups are keyed by their SinaLite group name;
 * the captain's "Printed Sides" step is the SinaLite `Stock` group. Groups the
 * captain did not name are kept (never dropped) and slotted between the named
 * groups and `Turnaround`, in SinaLite's original order.
 */
const CATEGORY_GROUP_ORDER = {
  "business-cards": [
    "size",
    "Stock",
    "Coating",
    "Round Corners",
    "Turnaround",
    "qty",
  ],
  postcards: [
    "size",
    "Stock",
    "Coating",
    "Scoring",
    "Bundling",
    "Turnaround",
    "qty",
  ],
  flyers: ["size", "Stock", "Coating", "Bundling", "Turnaround", "qty"],
  brochures: ["size", "Stock", "Coating", "Fold Type", "Turnaround", "qty"],
  "real-estate-signs": ["size", "Stock", "Grommets", "Turnaround", "qty"],
  "banners-signage": [
    "size",
    "Stock",
    "Grommets",
    "Hemming",
    "Turnaround",
    "qty",
  ],
  "ncr-forms": [
    "size",
    "Stock",
    "Coating",
    "Parts",
    "Variable Numbering",
    "Turnaround",
    "qty",
  ],
  "door-hangers": [
    "size",
    "Stock",
    "Coating",
    "Bindery",
    "Bundling",
    "Turnaround",
    "qty",
  ],
};

/** SinaLite round-corner group keys (two spellings, one label). */
const ROUND_CORNERS_KEYS = new Set(["Round Corners", "Rounded Corners"]);

/**
 * Sorts a SKU's option groups into the category's canonical display order.
 * Named groups follow the captain's order; groups the captain did not name
 * keep their SinaLite order and are placed after the named groups, right
 * before `Turnaround`. `qty` stays last. No group is dropped.
 */
export function sortOptionGroups(groups, categorySlug) {
  const canonical = CATEGORY_GROUP_ORDER[categorySlug] ?? [];
  const rankOf = (group) => {
    const key = group.group;
    const index = canonical.indexOf(key);
    if (index !== -1) return index;
    if (ROUND_CORNERS_KEYS.has(key)) {
      const roundCorners = canonical.indexOf("Round Corners");
      if (roundCorners !== -1) return roundCorners;
    }
    return null;
  };

  const indexed = (groups ?? []).map((group, index) => ({
    group,
    rank: rankOf(group),
    index,
  }));
  const named = indexed
    .filter((entry) => entry.rank !== null)
    .sort((a, b) => a.rank - b.rank || a.index - b.index);
  const extras = indexed
    .filter((entry) => entry.rank === null)
    .sort((a, b) => a.index - b.index);

  const result = [];
  const turnaroundIndex = named.findIndex(
    (entry) => entry.group.group === "Turnaround"
  );
  if (turnaroundIndex !== -1) {
    for (const entry of named.slice(0, turnaroundIndex)) {
      result.push(entry.group);
    }
    for (const entry of extras) result.push(entry.group);
    for (const entry of named.slice(turnaroundIndex)) {
      result.push(entry.group);
    }
  } else {
    for (const entry of named) result.push(entry.group);
    for (const entry of extras) result.push(entry.group);
  }
  return result;
}

/**
 * Normalises the SinaLite `Stock` group values to the captain's Printed Sides
 * wording: "Front only" / "Front and Back" (+ " (same image)" for the
 * coroplast same-image option). Option ids are unchanged.
 */
export function normalizePrintedSides(value) {
  const raw = String(value ?? "").trim();
  const sameImage = /same image/i.test(raw);
  const sided = /\b(\d)\s*(sides?|sided)/i.exec(raw);
  const count = sided ? Number(sided[1]) : null;
  if (count === 1) return "Front only";
  if (count === 2) {
    return sameImage ? "Front and Back (same image)" : "Front and Back";
  }
  if (/\(4\/0\)/.test(raw)) return "Front only";
  if (/\(4\/4\)/.test(raw)) return "Front and Back";
  return raw;
}

/**
 * Normalises one option value: Printed Sides wording for the `Stock` group,
 * "Yes"/"No" for bare YES/NO values, and trims stray whitespace. Meaning is
 * otherwise preserved and the option id is never touched.
 */
export function normalizeOptionValue(group, value) {
  const raw = String(value ?? "").trim();
  if (group === "Stock") return normalizePrintedSides(raw);
  if (/^(yes|no)$/i.test(raw)) {
    return raw.charAt(0).toUpperCase() + raw.slice(1).toLowerCase();
  }
  return raw;
}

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
  "door-hangers": 49,
};
const DEFAULT_DESIGN_FEE = 49;

/** Seeded design fee (CAD) for a category slug; anything not in the table is $49. */
export function seedDesignFeeFor(categorySlug) {
  return CATEGORY_DESIGN_FEES[categorySlug] ?? DEFAULT_DESIGN_FEE;
}

/**
 * Per-category seeded markup (price multiplier) applied when products are
 * seeded. Business Cards launch at 2.5 (`retail = round(basePrice x 2.5)`) and
 * door hangers launch at 1.9 (captain's launch decision); every other category
 * keeps the `pricing` global's `defaultMarkup` (1.6, no per-product override).
 * The create path always applies it; the upsert path only applies it when the
 * existing product has no explicit markup yet, so an operator's per-product
 * markup edit is never clobbered.
 */
const SEED_MARKUPS = {
  "business-cards": 2.5,
  "door-hangers": 1.9,
};

/**
 * Per-product seeded markup overrides, keyed by product slug, applied on top of
 * the category map. The 18pt business cards launch at 2 while the 14pt/16pt
 * variants keep the category's 2.5. Same create/upsert preservation rules as
 * `SEED_MARKUPS`.
 */
const SEED_PRODUCT_MARKUPS = {
  "business-cards-18pt-gloss-lamination": 2,
  "business-cards-18pt-matte-silk-lamination": 2,
};

/**
 * Seeded markup for a product (slug optional), or null to use the global
 * default: the per-product override wins over the category entry.
 */
export function seedMarkupFor(categorySlug, productSlug) {
  if (productSlug != null && SEED_PRODUCT_MARKUPS[productSlug] != null) {
    return SEED_PRODUCT_MARKUPS[productSlug];
  }
  return SEED_MARKUPS[categorySlug] ?? null;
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

export function mapSku(sku, categorySlug) {
  return {
    name: String(sku.name ?? "").trim(),
    sinaLiteProductId: String(sku.id),
    basePrice: sku.basePrice ?? undefined,
    minQuantity: sku.minQty ?? undefined,
    maxQuantity: sku.maxQty ?? undefined,
    optionGroups: sortOptionGroups(sku.optionGroups, categorySlug).map(
      (group) => ({
        group: group.group,
        label: GROUP_LABELS[group.group] ?? group.group,
        values: (group.options ?? []).map((option) => ({
          optionId: option.id,
          value: normalizeOptionValue(group.group, option.name),
        })),
      })
    ),
  };
}

/**
 * The product's Paper & Finish label: the curated variant name in `PRODUCTS`
 * (e.g. "14pt + AQ"), falling back to the old "category name minus product
 * name" derivation for products without one.
 */
export function paperFinishFor(variant, sku, group) {
  const variantName = String(variant?.name ?? "").trim();
  if (variantName) return variantName;
  const categoryName =
    CATEGORY_NAMES[group?.category] ?? group?.name ?? group?.category ?? "";
  const productName = String(sku?.name ?? "").trim();
  const prefix = `${categoryName} `;
  if (
    categoryName &&
    productName.length > categoryName.length &&
    productName.toLowerCase().startsWith(prefix.toLowerCase())
  ) {
    return productName.slice(prefix.length).trim();
  }
  return null;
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
      const mapped = mapSku(sku, group.category);
      const slug = slugify(mapped.name);
      productPlan.push({
        slug,
        categorySlug: group.category,
        seedMarkup: seedMarkupFor(group.category, slug),
        data: {
          name: mapped.name,
          slug,
          sinaLiteProductId: mapped.sinaLiteProductId,
          basePrice: mapped.basePrice,
          minQuantity: mapped.minQuantity,
          maxQuantity: mapped.maxQuantity,
          optionGroups: mapped.optionGroups,
          paperFinish: paperFinishFor(variant, sku, group),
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
    for (const doc of docs ?? []) ids.set(doc.slug, doc);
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
  const ids = new Map(
    [...existingIds.entries()].map(([slug, doc]) => [slug, doc.id])
  );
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
  const ids = new Map();
  for (const entry of plan.products) {
    const existing = existingIds.get(entry.slug);
    const existingId = existing?.id;
    const data = {
      ...entry.data,
      category: categoryIds.get(entry.categorySlug),
    };

    if (existingId) {
      if (mode === "create-missing") {
        stats.productsSkipped += 1;
        continue;
      }
      // Upsert: only apply the seeded markup when the product has no explicit
      // markup yet, so an operator's per-product markup edit is never clobbered.
      const updateData =
        entry.seedMarkup != null && existing?.markup == null
          ? { ...data, markup: entry.seedMarkup }
          : data;
      await payload.update({
        collection: "products",
        id: existingId,
        overrideAccess: true,
        data: updateData,
        req,
      });
      stats.productsUpdated += 1;
      continue;
    }

    if (!toCreate.has(entry.slug)) {
      stats.productsSkipped += 1;
      continue;
    }

    const createData =
      entry.seedMarkup != null ? { ...data, markup: entry.seedMarkup } : data;
    const created = await payload.create({
      collection: "products",
      overrideAccess: true,
      data: createData,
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
