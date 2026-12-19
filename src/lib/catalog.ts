import type { Product, ProductCategory } from "@/payload-types";
import {
  DEFAULT_MARKUP,
  type StorefrontOptionGroup,
  type StorefrontProduct,
  productFromPrice,
} from "./storefront";

/**
 * Pure catalogue assembly for the storefront surfaces (header mega menu, home
 * hero instant-price widget and "Shop by product" rail).
 *
 * Everything here is side-effect free: it maps Payload `Product` /
 * `ProductCategory` rows into the shapes the frontend renders, and computes
 * the honest "from $X" (the cheapest live price across a category) from the
 * same `productFromPrice` formula the rest of the storefront uses. No Payload,
 * no SinaLite, no database — so it is unit-testable in isolation.
 */

/** Canonical display order for the six featured categories (matches the kit). */
export const FEATURED_CATEGORY_SLUGS = [
  "business-cards",
  "flyers",
  "postcards",
  "brochures",
  "banners-signage",
  "election-signs",
] as const;

/** The remaining catalogue categories, shown in the mega-menu "More products" column. */
export const MORE_CATEGORY_SLUGS = [
  "real-estate-signs",
  "ncr-forms",
  "promotional-products",
] as const;

/** The four categories surfaced as toggles in the home instant-price widget. */
export const QUICK_QUOTE_CATEGORIES = [
  { slug: "business-cards", shortName: "Cards" },
  { slug: "flyers", shortName: "Flyers" },
  { slug: "postcards", shortName: "Postcards" },
  { slug: "real-estate-signs", shortName: "Signs" },
] as const;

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
export function toCatalogProduct(product: Product): CatalogProduct {
  return {
    ...toStorefrontProduct(product),
    image: product.image ?? null,
    description: product.description ?? null,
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
        .map(toCatalogProduct)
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

export type QuickQuoteCategory = {
  slug: string;
  name: string;
  shortName: string;
  image: string | null;
  products: CatalogProduct[];
};

/**
 * The home instant-price widget surface: the four quote categories, in the
 * kit's order, keeping only categories that actually have products to quote.
 */
export function buildQuickQuoteCategories(
  catalog: CatalogCategory[]
): QuickQuoteCategory[] {
  const bySlug = new Map(catalog.map((category) => [category.slug, category]));
  const result: QuickQuoteCategory[] = [];
  for (const entry of QUICK_QUOTE_CATEGORIES) {
    const category = bySlug.get(entry.slug);
    if (!category || category.products.length === 0) continue;
    result.push({
      slug: category.slug,
      name: category.name,
      shortName: entry.shortName,
      image: category.image,
      products: category.products,
    });
  }
  return result;
}

/**
 * The option ids the widget submits for a chosen product: every non-quantity
 * option group contributes its first value, except the size/turnaround groups
 * the widget lets the user override (those are passed explicitly). Excluding
 * the quantity group matches the server contract — quantity is derived
 * server-side from `quantity`, never sent as a client option id.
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
