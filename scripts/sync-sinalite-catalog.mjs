#!/usr/bin/env node
/**
 * Fetch + snapshot SinaLite's public pricing catalogue for gemprint.ca.
 *
 * Reads the anonymous pricing API (https://liveapi.sinalite.com, store 6 =
 * Canada) for the 7 launch products and writes a curated snapshot to
 * `src/data/sinalite-catalog.json`. The snapshot is the fallback the site
 * reads when the live API is down or changed, so it is committed to the repo.
 *
 * Plain Node (>= 18, global `fetch`), no runtime dependencies.
 *
 * Usage:
 *   node scripts/sync-sinalite-catalog.mjs
 *
 * What it does:
 *   1. GET /product               -> all SKUs (id, sku, name, category)
 *   2. GET /product/{id}/6        -> option groups + option ids (store 6)
 *   3. GET /variants/{id}/0       -> price matrix (the API exposes up to 1000
 *                                    price rows per SKU; higher-cardinality
 *                                    products are priced live at runtime and
 *                                    this snapshot holds a real, API-sourced
 *                                    sample plus the option lists)
 *
 * The snapshot is curated: only the 7 launch products (not all 192 SKUs) and
 * only the sizes / fold types / finishes the site actually shows (not, say,
 * all 16 flyer sizes or all 74 banner sizes). See CURATION below.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const API_BASE = "https://liveapi.sinalite.com";
const STORE_CODE = 6; // Canada
const OUT_PATH = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../src/data/sinalite-catalog.json"
);

/**
 * Storefront product definitions (the 7 launch products). Each product maps to
 * one or more SinaLite SKUs ("variants"). `category` is the gemprint.ca
 * category slug (src/utils/constants.tsx).
 */
const PRODUCTS = [
  {
    slug: "business-cards",
    name: "Business Cards",
    category: "business-cards",
    variants: [
      { sinaLiteProductId: 2, name: "14pt + AQ" },
      { sinaLiteProductId: 7, name: "14pt + UV (High Gloss)" },
      { sinaLiteProductId: 9, name: "18pt Matte / Silk Lamination" },
      { sinaLiteProductId: 10, name: "18pt Gloss Lamination" },
    ],
  },
  {
    slug: "postcards",
    name: "Postcards",
    category: "postcards",
    variants: [
      { sinaLiteProductId: 18, name: "14pt + AQ" },
      { sinaLiteProductId: 23, name: "14pt + Matte Finish" },
    ],
  },
  {
    slug: "flyers",
    name: "Flyers",
    category: "flyers",
    variants: [
      { sinaLiteProductId: 37, name: "100lb Gloss Text" },
      { sinaLiteProductId: 39, name: "100lb + Matte Finish" },
    ],
  },
  {
    slug: "brochures",
    name: "Brochures",
    category: "brochures",
    variants: [{ sinaLiteProductId: 43, name: "100lb Gloss Text (folded)" }],
  },
  {
    slug: "yard-signs",
    name: "Yard Signs",
    category: "real-estate-signs",
    variants: [{ sinaLiteProductId: 97, name: "4mm Coroplast" }],
  },
  {
    slug: "vinyl-banners",
    name: "Vinyl Banners",
    category: "banners-signage",
    variants: [
      { sinaLiteProductId: 102, name: "13oz Matte Vinyl" },
      { sinaLiteProductId: 103, name: "Pull Up Banner (13oz Matte)" },
    ],
  },
  {
    slug: "ncr-forms",
    name: "NCR Forms",
    category: "ncr-forms",
    variants: [{ sinaLiteProductId: 5547, name: "3-Part NCR Forms" }],
  },
];

/**
 * Per-SKU option curation. Key = SinaLite group name, value = the option ids
 * to keep. Groups not listed are kept in full. See the research report
 * `data/gemprint-online-print-research/report.md` §5.1 for why each subset.
 */
const CURATION = {
  // Business cards: keep every option (each SKU already exposes the right set).
  2: {},
  7: {},
  9: {},
  10: {},
  // Postcards: the site sells 4x6, 5x7, 6x9 (site copy matches these three).
  18: { size: [33, 34, 39], Bundling: [80] },
  23: { size: [33, 34, 39], Bundling: [80] },
  // Flyers: 8 standard sizes (site copy advertises a subset of the 16).
  37: {
    size: [35, 43, 113, 56, 96, 98, 102, 103],
    Bundling: [80],
  },
  39: {
    size: [35, 43, 113, 56, 96, 98, 102, 103],
    Bundling: [80],
  },
  // Brochures: restrict the 16 fold types to tri / Z / half (site copy).
  43: {
    "Fold Type": [118, 117, 115],
    "Do you have a folding sample?": [131],
    Bundling: [80],
  },
  // Yard signs: common lawn-sign sizes.
  97: { size: [102, 217, 265, 219, 262, 257] },
  // Vinyl banners: a curated size list (of 74 available).
  102: { size: [262, 219, 267, 271, 272, 265, 270, 357, 326, 343] },
  // Pull-up banner and NCR forms: keep every option.
  103: {},
  5547: {},
};

const productIds = new Set(
  PRODUCTS.flatMap((p) => p.variants.map((v) => v.sinaLiteProductId))
);

async function getJson(url) {
  const res = await fetch(url, {
    headers: { accept: "application/json", "user-agent": "gemprint-sync/1.0" },
  });
  if (!res.ok) {
    throw new Error(`GET ${url} -> HTTP ${res.status} ${res.statusText}`);
  }
  return res.json();
}

/**
 * POST /price/{id}/{storeCode} for one option combination. Returns the numeric
 * price, or null when the combination is not orderable (the API answers
 * `{"error":"N/A"}` for those — see the research report §2.4).
 */
async function priceCombo(id, optionIds) {
  const res = await fetch(`${API_BASE}/price/${id}/${STORE_CODE}`, {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      "user-agent": "gemprint-sync/1.0",
    },
    body: JSON.stringify({ productOptions: optionIds }),
  });
  if (!res.ok) {
    throw new Error(
      `POST /price/${id} -> HTTP ${res.status} ${res.statusText}`
    );
  }
  const body = await res.json();
  const raw = body?.price;
  const price = Number(raw);
  if (raw === undefined || raw === null || !Number.isFinite(price)) {
    return null;
  }
  return price;
}

function areaOf(sizeName) {
  const parts = String(sizeName).split(/\s*[xX]\s*/);
  if (parts.length !== 2) return null;
  const w = Number(parts[0]);
  const h = Number(parts[1]);
  if (!(Number.isFinite(w) && Number.isFinite(h))) return null;
  return w * h;
}

/**
 * The minimum-configuration price for a SKU — the reachable "from" price.
 *
 * Builds a canonical minimum config (minimum quantity, smallest size, 1-sided
 * stock, default finishing) and asks the API for every turnaround tier, taking
 * the cheapest valid answer. This matters because the `/variants` matrix is
 * capped at 1000 rows and, for high-cardinality SKUs, sorts small quantities
 * (whose option ids are large) out of that window.
 */
async function basePriceFor(id, optionGroups) {
  const byGroup = new Map(optionGroups.map((g) => [g.group, g]));

  const qty = byGroup.get("qty");
  if (!qty) return null;
  const minQtyOption = qty.options.reduce((best, o) => {
    const n = Number(o.name);
    if (!Number.isFinite(n)) return best;
    return !best || n < Number(best.name) ? o : best;
  }, null);
  if (!minQtyOption) return null;

  const size = byGroup.get("size");
  const minSizeOption = size
    ? size.options.reduce((best, o) => {
        const a = areaOf(o.name);
        if (a === null) return best;
        return !best || a < areaOf(best.name) ? o : best;
      }, null)
    : null;

  // Default finishing: the first (lowest-id) option of every group that is not
  // qty / size / turnaround. Lowest id is the no-frills default in this API.
  const finishing = optionGroups
    .filter((g) => !["qty", "size", "Turnaround"].includes(g.group))
    .map((g) => g.options[0])
    .filter(Boolean);

  const turnarounds = (byGroup.get("Turnaround")?.options ?? []).map(
    (o) => o.id
  );

  const candidateIds = [minQtyOption, minSizeOption, ...finishing]
    .filter(Boolean)
    .map((o) => o.id);

  const prices = [];
  for (const turnaroundId of turnarounds) {
    const price = await priceCombo(id, [...candidateIds, turnaroundId]);
    if (price !== null) prices.push(price);
  }
  return prices.length > 0 ? Math.min(...prices) : null;
}

function keepOption(option, skuId) {
  const keep = CURATION[skuId]?.[option.group];
  if (!keep) return true;
  return keep.includes(option.id);
}

function minMaxQty(optionGroups) {
  const qty = optionGroups.find((g) => g.group === "qty");
  if (!qty || qty.options.length === 0) return { minQty: null, maxQty: null };
  const quantities = qty.options
    .map((o) => Number(o.name))
    .filter((n) => Number.isFinite(n));
  if (quantities.length === 0) return { minQty: null, maxQty: null };
  return { minQty: Math.min(...quantities), maxQty: Math.max(...quantities) };
}

async function fetchSku(id, nameById) {
  const meta = nameById.get(id);
  if (!meta)
    throw new Error(`SKU ${id} not found in the SinaLite product list.`);

  const [optionRows] = await getJson(`${API_BASE}/product/${id}/${STORE_CODE}`);

  const curatedOptions = optionRows.filter((o) => keepOption(o, id));
  const byGroup = new Map();
  for (const option of curatedOptions) {
    if (!byGroup.has(option.group)) byGroup.set(option.group, []);
    byGroup.get(option.group).push(option);
  }
  const optionGroups = [...byGroup.entries()].map(([group, options]) => ({
    group,
    options: options
      .map((o) => ({ id: o.id, name: o.name }))
      .sort((a, b) => a.id - b.id),
  }));

  const allowedIds = new Set(curatedOptions.map((o) => o.id));

  const variants = await getJson(`${API_BASE}/variants/${id}/0`);
  const prices = (Array.isArray(variants) ? variants : [])
    .filter((v) => {
      if (typeof v?.price !== "number" && typeof v?.price !== "string")
        return false;
      if (typeof v?.key !== "string") return false;
      return v.key.split("-").every((part) => allowedIds.has(Number(part)));
    })
    .map((v) => ({ key: v.key, price: Number(v.price) }))
    .filter((v) => Number.isFinite(v.price));

  const { minQty, maxQty } = minMaxQty(optionGroups);
  const basePrice = await basePriceFor(id, optionGroups);

  return {
    id,
    sku: meta.sku,
    name: meta.name,
    category: meta.category,
    minQty,
    maxQty,
    optionGroups,
    basePrice,
    prices,
  };
}

async function main() {
  const all = await getJson(`${API_BASE}/product`);
  if (!Array.isArray(all))
    throw new Error("Unexpected /product response shape.");

  const nameById = new Map(all.map((p) => [p.id, p]));

  const sinaLiteProducts = {};
  const summary = [];
  for (const id of [...productIds].sort((a, b) => a - b)) {
    const sku = await fetchSku(id, nameById);
    sinaLiteProducts[id] = sku;
    summary.push(
      `${id}\t${sku.name}\tmin ${sku.minQty}\t${sku.optionGroups.length} groups\t${sku.prices.length} price rows\tbase ${sku.basePrice}`
    );
  }

  const snapshot = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    source: `${API_BASE} (store ${STORE_CODE} = Canada)`,
    storeCode: STORE_CODE,
    notes: [
      "Option groups are the configurator's choices (curated to what the site shows).",
      "Each SKU's `prices` array is the matrix the anonymous GET /variants/{id}/0 endpoint exposes, " +
        "which the API caps at 1000 rows and does not paginate. It is complete for the business-card " +
        "SKUs; for higher-cardinality products (postcards, flyers, brochures, coroplast, banners) it " +
        "is a real but partial sample. Price those combinations live via POST /price/{id}/6 at runtime; " +
        "fall back to `basePrice` (a real minimum-configuration price) or show 'price on request'.",
    ],
    sinaLiteProducts,
    products: PRODUCTS,
  };

  await mkdir(dirname(OUT_PATH), { recursive: true });
  // CRLF to match the repo's biome formatting convention (lineEnding: crlf).
  const body = `${JSON.stringify(snapshot, null, 2).replace(/\n/g, "\r\n")}\r\n`;
  await writeFile(OUT_PATH, body, "utf8");

  process.stdout.write(`Wrote ${OUT_PATH}\n`);
  process.stdout.write(`Synced ${summary.length} SinaLite SKUs:\n`);
  for (const line of summary) process.stdout.write(`  ${line}\n`);
}

main().catch((err) => {
  process.stderr.write(`sync-sinalite-catalog failed: ${err.message}\n`);
  process.exit(1);
});
