#!/usr/bin/env node
/**
 * Fetch + snapshot SinaLite's public pricing catalogue for gemprint.ca.
 *
 * Reads the anonymous pricing API (https://liveapi.sinalite.com, store 6 =
 * Canada) for the 8 launch categories (20 SKUs) and writes a curated snapshot to
 * `src/data/sinalite-catalog.json`. The snapshot seeds the Payload `products`
 * collection (option groups + the SKU's `basePrice` "from" price); runtime
 * storefront prices come from the stored `product-prices` matrix, so the
 * snapshot is never read at request time. It is committed to the repo.
 *
 * Plain Node (>= 18, global `fetch`), no runtime dependencies.
 *
 * Usage:
 *   node scripts/sync-sinalite-catalog.mjs
 *
 * What it does:
 *   1. GET /product               -> all SKUs (id, sku, name, category)
 *   2. GET /product/{id}/6        -> option groups + option ids (store 6)
 *   3. POST /price/{id}/6         -> minimum-configuration "from" price per SKU
 *                                    (the cheapest reachable combination, found
 *                                    by pricing options against the live engine)
 *
 * The snapshot is curated: only the 8 launch categories (20 SKUs) (not all 192 SKUs) and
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
 * Storefront product definitions (the 8 launch categories). Each product maps to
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
      { sinaLiteProductId: 15, name: "16pt + AQ" },
      { sinaLiteProductId: 16, name: "16pt + UV" },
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
      { sinaLiteProductId: 40, name: "80lb Enviro Uncoated" },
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
    variants: [{ sinaLiteProductId: 5547, name: "20lb Uncoated" }],
  },
  {
    slug: "door-hangers",
    name: "Door Hangers",
    category: "door-hangers",
    variants: [
      { sinaLiteProductId: 69, name: "14pt + AQ" },
      { sinaLiteProductId: 70, name: "14pt + UV (High Gloss)" },
      { sinaLiteProductId: 71, name: "14pt + Matte Finish" },
      { sinaLiteProductId: 72, name: "13pt Enviro Uncoated" },
    ],
  },
];

/**
 * Per-SKU option curation. Key = SinaLite group name, value = the option ids
 * to keep. Groups not listed are kept in full. The per-SKU comments below
 * explain why each subset is chosen.
 */
const CURATION = {
  // Business cards: keep every option (each SKU already exposes the right set).
  2: {},
  7: {},
  15: {},
  16: {},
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
  // 80lb flyer: the same curated sizes as the 100lb flyers, bundling off.
  40: {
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
  // Door hangers: both sizes (8.5 x 3.5 and 4.25 x 11) and both bindery
  // hole/slit options are shown; bundling is limited to "No bundling" like
  // the other launch categories (packaging is not a product choice).
  69: { Bundling: [80] },
  70: { Bundling: [80] },
  71: { Bundling: [80] },
  72: { Bundling: [80] },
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
 * `{"error":"N/A"}` for those).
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

/**
 * Cheapest price for one option combination, tried against every turnaround
 * tier. Returns null when no tier prices the combination (the API answers
 * `{"error":"N/A"}` for non-orderable combos).
 */
async function cheapestFor(id, candidateIds, turnaroundIds) {
  const prices = [];
  for (const turnaroundId of turnaroundIds) {
    const price = await priceCombo(id, [...candidateIds, turnaroundId]);
    if (price !== null) prices.push(price);
  }
  return prices.length > 0 ? Math.min(...prices) : null;
}

/**
 * The minimum-configuration price for a SKU — the reachable "from" price.
 *
 * Finds it by pricing options against POST /price rather than assuming option
 * id or size area implies cheapest (a slim size or a grommet finish is often
 * premium, not the default). Uses coordinate descent: hold every group but one
 * at its current cheapest option, sweep that group's options, and keep the
 * option that prices lowest, repeating until no group changes. The final
 * combination is re-priced across all turnaround tiers and the cheapest valid
 * answer is kept.
 */
function minQtyOptionFor(byGroup) {
  const qty = byGroup.get("qty");
  if (!qty) return null;
  return qty.options.reduce((best, o) => {
    const n = Number(o.name);
    if (!Number.isFinite(n)) return best;
    return !best || n < Number(best.name) ? o : best;
  }, null);
}

const FIXED_GROUPS = new Set(["qty", "Turnaround"]);

function variableGroupsOf(optionGroups) {
  return optionGroups.filter(
    (g) => !FIXED_GROUPS.has(g.group) && g.options.length > 0
  );
}

async function cheapestOptionForGroup(
  id,
  group,
  minQtyId,
  variableGroups,
  best,
  turnarounds
) {
  let bestOptionId = best.get(group.group);
  let bestPrice = Number.POSITIVE_INFINITY;
  for (const option of group.options) {
    const otherIds = variableGroups
      .filter((g) => g.group !== group.group)
      .map((g) => best.get(g.group));
    const price = await cheapestFor(
      id,
      [minQtyId, ...otherIds, option.id],
      turnarounds
    );
    if (price !== null && price < bestPrice) {
      bestPrice = price;
      bestOptionId = option.id;
    }
  }
  return bestOptionId;
}

async function basePriceFor(id, optionGroups) {
  const byGroup = new Map(optionGroups.map((g) => [g.group, g]));
  const minQtyOption = minQtyOptionFor(byGroup);
  if (!minQtyOption) return null;

  const turnarounds = (byGroup.get("Turnaround")?.options ?? []).map(
    (o) => o.id
  );
  const variableGroups = variableGroupsOf(optionGroups);
  const best = new Map(variableGroups.map((g) => [g.group, g.options[0].id]));

  let improved = true;
  while (improved) {
    improved = false;
    for (const group of variableGroups) {
      const current = best.get(group.group);
      const bestOptionId = await cheapestOptionForGroup(
        id,
        group,
        minQtyOption.id,
        variableGroups,
        best,
        turnarounds
      );
      if (bestOptionId !== current) {
        best.set(group.group, bestOptionId);
        improved = true;
      }
    }
  }

  const candidateIds = [
    minQtyOption.id,
    ...variableGroups.map((g) => best.get(g.group)),
  ];

  if (turnarounds.length === 0) {
    return { price: await priceCombo(id, candidateIds), winning: best };
  }

  let price = null;
  let winningTurnaroundId = null;
  let bestTurnaroundPrice = Number.POSITIVE_INFINITY;
  for (const turnaroundId of turnarounds) {
    const candidatePrice = await priceCombo(id, [
      ...candidateIds,
      turnaroundId,
    ]);
    if (candidatePrice !== null && candidatePrice < bestTurnaroundPrice) {
      bestTurnaroundPrice = candidatePrice;
      winningTurnaroundId = turnaroundId;
      price = candidatePrice;
    }
  }

  const winning = new Map(best);
  if (winningTurnaroundId !== null) {
    winning.set("Turnaround", winningTurnaroundId);
  }

  return { price, winning };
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
  const rawGroups = [...byGroup.entries()].map(([group, options]) => ({
    group,
    options: options
      .map((o) => ({ id: o.id, name: o.name }))
      .sort((a, b) => a.id - b.id),
  }));

  const basePriceResult = await basePriceFor(id, rawGroups);

  // Order every non-qty group cheapest-first so the configurator's "first
  // option" default is the minimum-price configuration.
  const optionGroups = rawGroups.map((group) => {
    const winningId = basePriceResult?.winning?.get(group.group);
    const options = group.options.slice();
    if (winningId != null) {
      options.sort((a, b) => {
        if (a.id === winningId) return -1;
        if (b.id === winningId) return 1;
        return a.id - b.id;
      });
    }
    return { group: group.group, options };
  });

  const { minQty, maxQty } = minMaxQty(optionGroups);

  return {
    id,
    sku: meta.sku,
    name: meta.name,
    category: meta.category,
    minQty,
    maxQty,
    optionGroups,
    basePrice: basePriceResult?.price ?? null,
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
      `${id}\t${sku.name}\tmin ${sku.minQty}\t${sku.optionGroups.length} groups\tbase ${sku.basePrice}`
    );
  }

  const snapshot = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    source: `${API_BASE} (store ${STORE_CODE} = Canada)`,
    storeCode: STORE_CODE,
    notes: [
      "Option groups are the configurator's choices (curated to what the site shows).",
      "Each non-qty option group is ordered cheapest-first so the configurator's default selection is the minimum-price configuration.",
      "`basePrice` is the SKU's minimum-configuration ('from') price, priced live via POST /price/{id}/6.",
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
