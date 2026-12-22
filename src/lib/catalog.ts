import type { Product, ProductCategory } from "@/payload-types";
import {
  DEFAULT_MARKUP,
  type StorefrontOptionGroup,
  type StorefrontProduct,
  priceBreakSteps,
  productFromPrice,
} from "./storefront";

/**
 * Pure catalogue assembly for the storefront surfaces (header mega menu and
 * category dropdowns, home hero instant-price widget, category pages and the
 * "Shop by category" / "Explore other print categories" rail).
 *
 * Everything here is side-effect free: it maps Payload `Product` /
 * `ProductCategory` rows into the shapes the frontend renders, and computes
 * the honest "from $X" (per product, and the cheapest live price across a
 * category) from the same `productFromPrice` formula the rest of the
 * storefront uses. No Payload, no SinaLite, no database — so it is
 * unit-testable in isolation.
 */

/** Canonical display order for the six featured categories (matches the kit). */
export const FEATURED_CATEGORY_SLUGS = [
  "business-cards",
  "flyers",
  "postcards",
  "brochures",
  "banners-signage",
  "real-estate-signs",
] as const;

/** The remaining catalogue categories, shown in the mega-menu "More products" column. */
export const MORE_CATEGORY_SLUGS = [
  "ncr-forms",
  "promotional-products",
] as const;

/**
 * The four fixed products surfaced as tabs in the home instant-price widget
 * (captain-specified): one concrete SKU each — 14pt AQ business cards, 100lb
 * flyers, 14pt postcards and yard signs — not category→product mapping.
 */
export const QUICK_QUOTE_PRODUCTS = [
  { slug: "business-cards-14pt-aq", shortName: "Cards" },
  { slug: "flyers-100lb-gloss-text", shortName: "Flyers" },
  { slug: "postcards-14pt-aq", shortName: "Postcards" },
  { slug: "4mm-coroplast-yard-signs", shortName: "Signs" },
] as const;

/**
 * The rebuild-kit product photography (`public/images/products/*.webp`) keyed
 * by category slug. The instant-price widget resolves its photos from here so
 * an unseeded/null Payload `image` field can never leave the widget blank or
 * falling back to old repo imagery.
 */
export const KIT_CATEGORY_IMAGES: Record<string, string> = {
  "business-cards": "/images/products/business-cards.webp",
  flyers: "/images/products/flyers.webp",
  postcards: "/images/products/postcards.webp",
  brochures: "/images/products/brochures.webp",
  "banners-signage": "/images/products/banners.webp",
  "real-estate-signs": "/images/products/lawn-signs.webp",
};

/** The four quick-quote SKUs mapped onto the kit photography. */
export const KIT_PRODUCT_IMAGES: Record<string, string> = {
  "business-cards-14pt-aq": KIT_CATEGORY_IMAGES["business-cards"],
  "flyers-100lb-gloss-text": KIT_CATEGORY_IMAGES.flyers,
  "postcards-14pt-aq": KIT_CATEGORY_IMAGES.postcards,
  "4mm-coroplast-yard-signs": KIT_CATEGORY_IMAGES["real-estate-signs"],
};

/** Kit photo for a product or category slug, or null when the kit has none. */
export function kitImageForSlug(
  slug: string | null | undefined
): string | null {
  if (!slug) return null;
  return KIT_PRODUCT_IMAGES[slug] ?? KIT_CATEGORY_IMAGES[slug] ?? null;
}

/**
 * Resolves the photo the instant-price widget shows: the kit photography wins
 * (product slug first, then category slug), falling back to the catalogue image
 * only when the kit has no matching shot.
 */
export function quickQuoteImage(args: {
  productSlug?: string | null;
  categorySlug?: string | null;
  image?: string | null;
}): string | null {
  return (
    kitImageForSlug(args.productSlug) ??
    kitImageForSlug(args.categorySlug) ??
    args.image ??
    null
  );
}

/** Short, factual blurbs for the mega menu / mobile sheet (descriptive copy, not pricing). */
export const CATEGORY_BLURBS: Record<string, string> = {
  "business-cards": "Matte, gloss UV & laminated",
  flyers: "Full colour, single or double sided",
  postcards: "EDDM-ready & direct mail",
  brochures: "Bi-fold, tri-fold & Z-fold",
  "banners-signage": "Roll-ups, vinyl & foam board",
  "election-signs": "Coroplast with H-stakes",
  "real-estate-signs": "Riders, frames & posts",
  "ncr-forms": "Carbonless 2 & 3 part",
  "promotional-products": "Branded merch & giveaways",
};

export type CatalogProduct = StorefrontProduct & {
  image: string | null;
  description: string | null;
  /** The cheapest live price for this product (same formula as the product page). */
  fromPrice?: number | null;
};

export type CatalogCategory = {
  id: number;
  name: string;
  slug: string;
  description: string | null;
  image: string | null;
  blurb: string | null;
  fromPrice: number | null;
  featured: boolean;
  products: CatalogProduct[];
};

/** Maps a Payload product row into the storefront product shape (one SinaLite SKU). */
export function toStorefrontProduct(product: Product): StorefrontProduct {
  return {
    id: product.id,
    name: product.name,
    slug: product.slug,
    sinaLiteProductId: product.sinaLiteProductId,
    basePrice: product.basePrice,
    minQuantity: product.minQuantity,
    maxQuantity: product.maxQuantity,
    markup: product.markup,
    optionGroups: (product.optionGroups ?? []).map((group) => ({
      group: group.group,
      label: group.label,
      values: (group.values ?? []).map((option) => ({
        optionId: option.optionId,
        value: option.value,
      })),
    })),
  };
}

/** Maps a Payload product row into the catalogue product shape the surfaces render. */
export function toCatalogProduct(
  product: Product,
  defaultMarkup: number = DEFAULT_MARKUP
): CatalogProduct {
  return {
    ...toStorefrontProduct(product),
    image: product.image ?? null,
    description: product.description ?? null,
    fromPrice: productFromPrice(product, defaultMarkup),
  };
}

function categoryIdOf(product: Product): number | null {
  const category = product.category;
  if (category == null) return null;
  if (typeof category === "number") return category;
  return category.id;
}

/**
 * The cheapest "from" price across a category's products. Returns `null` when
 * no product in the category has a live price (the surface then renders
 * "Price on request" rather than inventing a number).
 */
export function categoryFromPrice(
  products: Pick<StorefrontProduct, "basePrice" | "markup">[],
  defaultMarkup: number
): number | null {
  let cheapest: number | null = null;
  for (const product of products) {
    const price = productFromPrice(product, defaultMarkup);
    if (price != null && (cheapest == null || price < cheapest)) {
      cheapest = price;
    }
  }
  return cheapest;
}

function sortSlugs(slug: string): number {
  const featuredIndex = FEATURED_CATEGORY_SLUGS.indexOf(
    slug as (typeof FEATURED_CATEGORY_SLUGS)[number]
  );
  if (featuredIndex !== -1) return featuredIndex;
  const moreIndex = MORE_CATEGORY_SLUGS.indexOf(
    slug as (typeof MORE_CATEGORY_SLUGS)[number]
  );
  if (moreIndex !== -1) return FEATURED_CATEGORY_SLUGS.length + moreIndex;
  return Number.MAX_SAFE_INTEGER;
}

/**
 * Groups active products under their categories, computes each category's
 * `fromPrice`, resolves a display image (`imageFor` wins, then the first
 * product image) and returns the categories in a stable display order
 * (featured → "more products" → the rest alphabetically).
 */
export function buildCatalog(args: {
  categories: ProductCategory[];
  products: Product[];
  defaultMarkup?: number;
  imageFor?: (slug: string) => string | null;
}): CatalogCategory[] {
  const markup = args.defaultMarkup ?? DEFAULT_MARKUP;
  const imageFor = args.imageFor ?? (() => null);

  return args.categories
    .map((category) => {
      const products = args.products
        .filter((product) => categoryIdOf(product) === category.id)
        .map((product) => toCatalogProduct(product, markup))
        .sort((a, b) => a.name.localeCompare(b.name));
      const resolvedImage =
        imageFor(category.slug) ??
        products.find((product) => product.image)?.image ??
        null;
      return {
        id: category.id,
        name: category.name,
        slug: category.slug,
        description: category.description ?? null,
        image: resolvedImage,
        blurb: CATEGORY_BLURBS[category.slug] ?? null,
        fromPrice: categoryFromPrice(products, markup),
        featured: (FEATURED_CATEGORY_SLUGS as readonly string[]).includes(
          category.slug
        ),
        products,
      };
    })
    .sort((a, b) => {
      const order = sortSlugs(a.slug) - sortSlugs(b.slug);
      if (order !== 0) return order;
      return a.name.localeCompare(b.name);
    });
}

export type QuickQuoteProduct = {
  slug: string;
  name: string;
  shortName: string;
  image: string | null;
  categorySlug: string;
  product: CatalogProduct;
};

/**
 * The home instant-price widget surface: the four fixed quote products, in
 * the kit's order, keeping only the SKUs that exist in the catalogue.
 */
export function buildQuickQuoteProducts(
  catalog: CatalogCategory[]
): QuickQuoteProduct[] {
  const productBySlug = new Map<
    string,
    { product: CatalogProduct; categorySlug: string }
  >();
  for (const category of catalog) {
    for (const product of category.products) {
      productBySlug.set(product.slug, { product, categorySlug: category.slug });
    }
  }
  const result: QuickQuoteProduct[] = [];
  for (const entry of QUICK_QUOTE_PRODUCTS) {
    const match = productBySlug.get(entry.slug);
    if (!match) continue;
    result.push({
      slug: match.product.slug,
      name: match.product.name,
      shortName: entry.shortName,
      image: quickQuoteImage({
        productSlug: match.product.slug,
        categorySlug: match.categorySlug,
        image: match.product.image,
      }),
      categorySlug: match.categorySlug,
      product: match.product,
    });
  }
  return result;
}

/**
 * Canonical option-group order the instant-price widget renders for every
 * product: Size → Sides (Stock) → Coating → the other production options →
 * Turnaround → Quantity last. Unknown groups sort alphabetically after the
 * known ones; quantity always sorts last.
 */
const CANONICAL_GROUP_RANKS: Record<string, number> = {
  size: 0,
  sides: 1,
  stock: 1,
  coating: 2,
  "fold type": 3,
  fold: 3,
  folding: 3,
  scoring: 4,
  score: 4,
  corners: 5,
  "round corners": 5,
  "rounded corners": 5,
  bundling: 6,
  grommets: 7,
  grommet: 7,
  hemming: 8,
  hem: 8,
  turnaround: 9,
};

const QUANTITY_GROUP_KEYS = new Set(["qty", "quantity"]);

function normalizeGroupKey(value: string | null | undefined): string {
  return (value ?? "")
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** True when the group is the product's quantity (price-break) group. */
export function isQuantityGroup(group: {
  group?: string | null;
  label?: string | null;
}): boolean {
  return (
    QUANTITY_GROUP_KEYS.has(normalizeGroupKey(group.group)) ||
    normalizeGroupKey(group.label) === "quantity"
  );
}

/** True when the group is the product's size group. */
export function isSizeGroup(group: {
  group?: string | null;
  label?: string | null;
}): boolean {
  const key = normalizeGroupKey(group.group);
  const label = normalizeGroupKey(group.label);
  return (
    key === "size" ||
    key.includes("size") ||
    label === "size" ||
    label.includes("size")
  );
}

function canonicalRank(group: {
  group?: string | null;
  label?: string | null;
}): number | null {
  const byGroup = CANONICAL_GROUP_RANKS[normalizeGroupKey(group.group)];
  if (byGroup != null) return byGroup;
  const byLabel = CANONICAL_GROUP_RANKS[normalizeGroupKey(group.label)];
  return byLabel ?? null;
}

type RankedOptionGroup<T> = {
  group: T;
  index: number;
  quantity: boolean;
  rank: number | null;
};

function compareRankedGroups<
  T extends { group: string; label?: string | null },
>(a: RankedOptionGroup<T>, b: RankedOptionGroup<T>): number {
  if (a.quantity !== b.quantity) return a.quantity ? 1 : -1;
  if (a.quantity && b.quantity) return a.index - b.index;

  if (a.rank == null && b.rank != null) return 1;
  if (a.rank != null && b.rank == null) return -1;
  if (a.rank != null && b.rank != null && a.rank !== b.rank) {
    return a.rank - b.rank;
  }

  const nameCompare = (a.group.label ?? a.group.group).localeCompare(
    b.group.label ?? b.group.group
  );
  if (nameCompare !== 0) return nameCompare;
  return a.index - b.index;
}

/**
 * Sorts option groups into the canonical widget order without mutating the
 * input. Known groups follow the canonical rank; unknown groups sort
 * alphabetically after the known ones; the quantity group is always last.
 */
export function orderOptionGroups<
  T extends { group: string; label?: string | null },
>(optionGroups: T[] | null | undefined): T[] {
  return (optionGroups ?? [])
    .map((group, index) => ({
      group,
      index,
      quantity: isQuantityGroup(group),
      rank: canonicalRank(group),
    }))
    .sort(compareRankedGroups)
    .map((entry) => entry.group);
}

/** The canonical default business-card size (label matching tolerates spacing/case/quotes). */
export const BUSINESS_CARD_DEFAULT_SIZE = "3.5 x 2";

/** True when a size label means 3.5 x 2 (tolerates 3.5x2, 3.5" x 2", spacing/case). */
export function matchesBusinessCardSize(value: string): boolean {
  const normalized = value
    .toLowerCase()
    .replace(/[\s"'\u201d\u2033]+/g, "")
    .replace(/inch(es)?$/, "in")
    .replace(/\.$/, "");
  return /^3\.5x2(in)?$/.test(normalized);
}

/** True when the product/category is a business-card SKU. */
export function isBusinessCardProduct(
  product: { slug?: string | null },
  categorySlug?: string | null
): boolean {
  const category = (categorySlug ?? "").toLowerCase();
  const slug = (product.slug ?? "").toLowerCase();
  return (
    category === "business-cards" ||
    slug.startsWith("business-cards") ||
    slug.includes("business-card")
  );
}

/**
 * The default option id for one group: the first value, except the Size group
 * on business cards where the 3.5 x 2 value wins.
 */
export function defaultOptionId(
  group: StorefrontOptionGroup,
  options: { businessCardSize?: boolean } = {}
): number | null {
  const values = group.values ?? [];
  if (options.businessCardSize && isSizeGroup(group)) {
    const match = values.find((option) =>
      matchesBusinessCardSize(option.value)
    );
    if (match) return match.optionId;
  }
  return values[0]?.optionId ?? null;
}

/**
 * The widget's default selections for a product: canonical group order,
 * business cards default to 3.5 x 2, everything else keeps first-value
 * defaults.
 */
export function widgetDefaultOptions(
  product: Pick<CatalogProduct, "slug" | "optionGroups">,
  categorySlug?: string | null
): Record<string, number> {
  const businessCardSize = isBusinessCardProduct(product, categorySlug);
  const options: Record<string, number> = {};
  for (const group of orderOptionGroups(product.optionGroups)) {
    if (isQuantityGroup(group)) continue;
    const optionId = defaultOptionId(group, { businessCardSize });
    if (optionId != null) options[group.group] = optionId;
  }
  return options;
}

/** The widget's default quantity: the product's lowest price break. */
export function widgetDefaultQuantity(
  product: Pick<
    StorefrontProduct,
    "optionGroups" | "minQuantity" | "maxQuantity"
  >
): number | null {
  return priceBreakSteps(product)[0] ?? null;
}

/**
 * The option ids the widget submits for a chosen product: every non-quantity
 * option group contributes the user's selection when present, otherwise its
 * first value (the widget now exposes every option group, like the product
 * page). Excluding the quantity group matches the server contract — quantity
 * is derived server-side from `quantity`, never sent as a client option id.
 */
export function widgetDefaultOptionIds(
  optionGroups: StorefrontOptionGroup[] | null | undefined,
  overrides: Record<string, number> = {}
): number[] {
  const ids: number[] = [];
  for (const group of optionGroups ?? []) {
    if (group.group === "qty") continue;
    const override = overrides[group.group];
    const first = group.values?.[0];
    if (override != null) {
      ids.push(override);
    } else if (first) {
      ids.push(first.optionId);
    }
  }
  return ids;
}
