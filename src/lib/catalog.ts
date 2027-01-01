import {
  CATEGORY_IMAGES,
  PRODUCT_IMAGES,
  primaryImageFor,
} from "@/lib/product-images";
import {
  DEFAULT_MARKUP,
  type StorefrontOptionGroup,
  type StorefrontProduct,
  priceBreakSteps,
  productFromPrice,
} from "@/lib/storefront";
import type { Product, ProductCategory } from "@/payload-types";

/**
 * Pure catalogue assembly for the storefront surfaces (header mega menu and
 * category dropdowns, home hero instant-price widget, category pages and the
 * "Shop by category" / "Explore other print categories" rail).
 *
 * Everything here is side-effect free: it maps Payload `Product` /
 * `ProductCategory` rows into the shapes the frontend renders, and computes
 * the honest "from $X" (per product, and the cheapest price across a
 * category) from `basePrice × markup`. The sparse `product-prices` cache is
 * deliberately NOT used for the from-price: `products.basePrice` is kept at
 * its seeded/operator-edited wholesale value (no scheduled scan). No Payload, no
 * SinaLite, no database — so it is unit-testable in isolation.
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
  "door-hangers",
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
 * Kit photo for a product or category slug, resolved from the shared
 * `product-images.data.json` map (product-level photography wins over the
 * category gallery), or null when the kit has none.
 */
export function kitImageForSlug(
  slug: string | null | undefined
): string | null {
  if (!slug) return null;
  return PRODUCT_IMAGES[slug] ?? CATEGORY_IMAGES[slug] ?? null;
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

/**
 * The image a category page card renders: the kit's per-product card photo
 * wins, then the shared product photography mapping, then the category hero.
 */
export function categoryPageCardImage(args: {
  copyImage?: string | null;
  slug?: string | null;
  categorySlug?: string | null;
  image?: string | null;
  fallbackImage: string;
}): string {
  return (
    args.copyImage ??
    primaryImageFor({
      slug: args.slug,
      categorySlug: args.categorySlug,
      image: args.image,
    }) ??
    args.fallbackImage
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
  "door-hangers": "Doorknob cut-outs, full colour",
  "promotional-products": "Branded merch & giveaways",
};

export type CatalogProduct = StorefrontProduct & {
  image: string | null;
  description: string | null;
  /** The "from $X" price = basePrice × markup (seeded/operator-edited base). */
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
  defaultMarkup: number = DEFAULT_MARKUP,
  categorySlug?: string | null
): CatalogProduct {
  return {
    ...toStorefrontProduct(product),
    image: primaryImageFor({
      slug: product.slug,
      categorySlug,
      image: product.image,
    }),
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
 * no product in the category has a price (the surface then renders
 * "Price on request" rather than inventing a number).
 */
export function categoryFromPrice(
  products: (Pick<StorefrontProduct, "basePrice" | "markup"> & {
    fromPrice?: number | null;
  })[],
  defaultMarkup: number
): number | null {
  let cheapest: number | null = null;
  for (const product of products) {
    // Prefer an already-computed from-price (stored cheapest, with the
    // basePrice fallback applied); otherwise derive it from basePrice.
    const price =
      product.fromPrice !== undefined
        ? product.fromPrice
        : productFromPrice(product, defaultMarkup);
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
        .map((product) => toCatalogProduct(product, markup, category.slug))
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

/**
 * Returns the option groups in the product's stored order (a copy, so the
 * input is never mutated). The seed persists the captain's display order, so
 * the instant-price widget and the product pages render the same order.
 */
export function orderOptionGroups<
  T extends { group: string; label?: string | null },
>(optionGroups: T[] | null | undefined): T[] {
  return [...(optionGroups ?? [])];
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
 * The widget's default selections for a product: stored group order,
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
