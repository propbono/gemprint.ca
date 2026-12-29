import type { StorefrontOptionGroup } from "./storefront";

/**
 * Category-page editorial content from the designer's rebuild kit v2
 * (`.v0-cms/categories/*.md` + `components/category/category-page.tsx`).
 *
 * The kit's prototype product slugs (e.g. `classic-matte`) are NOT catalogue
 * SKUs, so `cardCopy` is keyed by our live Payload product slug instead: the
 * page renders the live catalogue products (with live `fromPrice`) and layers
 * the kit's product photo / description / config seed onto each matching SKU.
 * A kit seed field only becomes a `?config=` option id when it actually maps
 * to one of that product's option values (`resolveConfigSeed`), otherwise the
 * card links to the product page without a seed.
 *
 * Copy for the kit categories is taken verbatim from the kit (category
 * eyebrows, descriptions, feature bands and product card descriptions) — no
 * new claims or prices. The door-hangers entry was authored in-repo in the
 * same voice (also no new claims or prices). Categories the kit does not cover
 * (ncr-forms, promotional-products, election-signs) fall back to the existing
 * repo constants on the page.
 */
export type CategorySeed = {
  size?: string;
  stock?: string;
  sides?: string;
};

export type CategoryCardCopy = {
  description: string;
  image?: string;
  seed?: CategorySeed;
};

export type CategoryContent = {
  title: string;
  eyebrow: string;
  description: string;
  heroImage: string;
  featureTitle: string;
  featureDescription: string;
  /** Kit card copy keyed by our live catalogue product slug. */
  cardCopy?: Record<string, CategoryCardCopy>;
};

export const CATEGORY_CONTENT: Record<string, CategoryContent> = {
  "business-cards": {
    title: "Business Cards",
    eyebrow: "Make your first impression count",
    description:
      "Premium business cards printed in Toronto on substantial stocks, with finishes that make every introduction feel considered.",
    heroImage: "/images/categories/category-business-cards.webp",
    featureTitle: "A card worth keeping",
    featureDescription:
      "Pick your stock, finish and format. Every order is checked by a real person, and you approve a digital proof before we print.",
    cardCopy: {
      "business-cards-14pt-aq": {
        description: "Vivid colour with a polished, high-shine coating.",
        image: "/images/categories/category-business-cards.webp",
        seed: {
          size: "3.5 × 2 in",
          stock: "16pt Gloss UV",
          sides: "Front & back",
        },
      },
      "business-cards-14pt-uv-high-gloss": {
        description: "Vivid colour with a polished, high-shine coating.",
        image: "/images/products/business-cards-flatlay.webp",
        seed: {
          size: "3.5 × 2 in",
          stock: "16pt Gloss UV",
          sides: "Front & back",
        },
      },
      "business-cards-18pt-matte-silk-lamination": {
        description: "Extra-thick cards with a soft-touch, premium finish.",
        image: "/images/products/business-cards-detail.webp",
        seed: {
          size: "3.5 × 2 in",
          stock: "32pt Silk Laminated",
          sides: "Front & back",
        },
      },
      "business-cards-18pt-gloss-lamination": {
        description: "Vivid colour with a polished, high-shine coating.",
        image: "/images/products/business-cards-hand.webp",
        seed: {
          size: "3.5 × 2 in",
          stock: "16pt Gloss UV",
          sides: "Front & back",
        },
      },
    },
  },
  flyers: {
    title: "Flyers",
    eyebrow: "Put your message in hand",
    description:
      "Full-colour flyers for launches, events, menus and local campaigns — printed sharply and ready to share.",
    heroImage: "/images/categories/category-flyers.webp",
    featureTitle: "Made to move your message",
    featureDescription:
      "Choose a size, stock and print treatment to suit the way you will hand out, display or deliver your flyers.",
    cardCopy: {
      "flyers-100lb-gloss-text": {
        description: "The familiar 8.5 × 11 format for promotions and menus.",
        image: "/images/categories/category-flyers.webp",
        seed: {
          size: "8.5 × 11 in",
          stock: "100lb Gloss Text",
          sides: "Front only",
        },
      },
      "flyers-100lb-matte-finish": {
        description: "Compact handouts that are easy to distribute.",
        image: "/images/products/flyers.webp",
        seed: {
          size: "5.5 × 8.5 in",
          stock: "100lb Matte Text",
          sides: "Front & back",
        },
      },
    },
  },
  postcards: {
    title: "Postcards",
    eyebrow: "Arrive in the mailbox, stay on the desk",
    description:
      "Sturdy, full-colour postcards for direct mail, thank-yous and promotions, printed on substantial card stock.",
    heroImage: "/images/categories/category-postcards.webp",
    featureTitle: "Mail-ready, display-worthy",
    featureDescription:
      "Find the size and finish that fits your campaign. Add a reverse side for your message, address details or a response prompt.",
    cardCopy: {
      "postcards-14pt-aq": {
        description: "A classic postcard size for mailers and thank-you notes.",
        image: "/images/categories/category-postcards.webp",
        seed: {
          size: "4 × 6 in",
          stock: "16pt Matte",
          sides: "Front & back",
        },
      },
      "postcards-14pt-matte-finish": {
        description: "Extra room for a photo, offer or event announcement.",
        image: "/images/products/postcards.webp",
        seed: {
          size: "5 × 7 in",
          stock: "16pt Gloss UV",
          sides: "Front & back",
        },
      },
    },
  },
  brochures: {
    title: "Brochures",
    eyebrow: "More room for the whole story",
    description:
      "Folded brochures give your products, services and destinations room to unfold — with crisp colour and precise finishing.",
    heroImage: "/images/categories/category-brochures.webp",
    featureTitle: "The right fold for your story",
    featureDescription:
      "Select your format and finish, then send us your print-ready file. Our team checks the artwork and shares a proof before production.",
    cardCopy: {
      "brochures-100lb-gloss-text": {
        description: "A clean four-panel format for concise product stories.",
        image: "/images/categories/category-brochures.webp",
      },
    },
  },
  "banners-signage": {
    title: "Banners & Signage",
    eyebrow: "Get noticed from across the room",
    description:
      "Large-format banners and display signs built for storefronts, events, trade shows and busy public spaces.",
    heroImage: "/images/categories/category-banners.webp",
    featureTitle: "Signage for every kind of space",
    featureDescription:
      "Choose portable displays or durable panels in a format that fits your space. Need another size? Ask our Toronto print team for a custom quote.",
    cardCopy: {
      "banners-13oz-matte-vinyl": {
        description:
          "Bold, flexible signage for indoor and outdoor promotions.",
        image: "/images/categories/category-banners.webp",
      },
      "pull-up-banners-13oz-matte-vinyl-silverbase": {
        description: "Portable roll-up displays for events and retail spaces.",
        image: "/images/categories/category-banners.webp",
      },
    },
  },
  "real-estate-signs": {
    title: "Real Estate Signs",
    eyebrow: "Make every listing easy to find",
    description:
      "Professional real estate signs, riders and open-house displays that keep your name visible from the curb to the showing.",
    heroImage: "/images/categories/category-real-estate-signs.webp",
    featureTitle: "A complete property sign system",
    featureDescription:
      "Pair a durable main sign with riders and directional signs. All artwork receives a free file check before production.",
    cardCopy: {
      "4mm-coroplast-yard-signs": {
        description:
          "Crisp, weather-ready panels for listings and property promotions.",
        image: "/images/categories/category-real-estate-signs.webp",
      },
    },
  },
  "door-hangers": {
    title: "Door Hangers",
    eyebrow: "Reach every door on the block",
    description:
      "Full-colour door hangers with a doorknob cut-out, printed in Toronto on sturdy card stock for local campaigns, service calls and neighbourhood outreach.",
    heroImage: "/images/categories/category-door-hangers.webp",
    featureTitle: "Hangs on, gets noticed",
    featureDescription:
      "Choose your size, finish and sides. Every hanger is die-cut with a doorknob hole and slit so it stays put, and every order gets a free file check before we print.",
    cardCopy: {
      "door-hangers-14pt-aq": {
        description: "Crisp, high-shine door hangers for local campaigns.",
        image: "/images/products/door-hangers-14pt-aq.webp",
        seed: { size: "8.5 × 3.5 in", sides: "Front & back" },
      },
      "door-hangers-14pt-uv-high-gloss": {
        description:
          "Bold, ultra-glossy door hangers with vivid, protected colour.",
        image: "/images/products/door-hangers-14pt-uv-high-gloss.webp",
        seed: { size: "8.5 × 3.5 in", sides: "Front & back" },
      },
      "door-hangers-14pt-matte-finish": {
        description:
          "A soft, non-glare matte finish for a clean, understated look.",
        image: "/images/products/door-hangers-14pt-matte-finish.webp",
        seed: { size: "8.5 × 3.5 in", sides: "Front & back" },
      },
      "door-hangers-13pt-enviro-uncoated": {
        description:
          "An eco-friendly uncoated stock with a natural, tactile feel.",
        image: "/images/products/door-hangers-13pt-enviro-uncoated.webp",
        seed: { size: "8.5 × 3.5 in", sides: "Front & back" },
      },
    },
  },
};

/** Kit content for a category slug, or null when the kit does not cover it. */
export function getCategoryContent(slug: string): CategoryContent | null {
  return CATEGORY_CONTENT[slug] ?? null;
}

function isQuantityGroup(group: StorefrontOptionGroup): boolean {
  const key = group.group.toLowerCase();
  const label = (group.label ?? "").toLowerCase();
  return key === "qty" || key === "quantity" || label === "quantity";
}

function groupText(group: StorefrontOptionGroup): string {
  return `${group.group} ${group.label ?? ""}`.toLowerCase();
}

function isSizeGroup(group: StorefrontOptionGroup): boolean {
  return groupText(group).includes("size");
}

function isSidesGroup(group: StorefrontOptionGroup): boolean {
  const text = groupText(group);
  return (
    /\bsides?\b/.test(text) ||
    text.includes("printed 1 side") ||
    text.includes("printed 2 side")
  );
}

function normalizeDimension(value: string): string {
  const cleaned = value
    .toLowerCase()
    .replace(/[\u00d7\u2715]/g, " x ")
    .replace(/["'\u201d\u2033]/g, "")
    .replace(/\b(in|inch|inches)\.?/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const parts = cleaned
    .split(" x ")
    .map((part) => part.trim())
    .filter(Boolean);
  if (
    parts.length === 2 &&
    parts.every((part) => Number.isFinite(Number(part)))
  ) {
    const [short, long] = parts.map(Number).sort((a, b) => a - b);
    return `${short}x${long}`;
  }
  return cleaned.replace(/\s*x\s*/g, "x");
}

function matchSizeOption(
  group: StorefrontOptionGroup,
  size: string
): number | null {
  const target = normalizeDimension(size);
  const option = (group.values ?? []).find(
    (candidate) => normalizeDimension(candidate.value) === target
  );
  return option ? option.optionId : null;
}

function matchSidesOption(
  group: StorefrontOptionGroup,
  sides: string
): number | null {
  const normalized = sides.toLowerCase();
  const wantsBack = /back|2\s*sides?|double/.test(normalized);
  const wantsFrontOnly = /front only|1\s*side|single/.test(normalized);
  if (!(wantsBack || wantsFrontOnly)) return null;
  const matcher = wantsBack
    ? /front and back|2\s*sides?|2\s*sided|4\/4|double/
    : /front only|1\s*side|1\s*sided|4\/0|single/;
  const option = (group.values ?? []).find((candidate) =>
    matcher.test(candidate.value.toLowerCase())
  );
  return option ? option.optionId : null;
}

function matchStockOption(
  group: StorefrontOptionGroup,
  stock: string
): number | null {
  const target = stock.toLowerCase().replace(/\s+/g, " ").trim();
  if (!target) return null;
  const option = (group.values ?? []).find((candidate) => {
    const value = candidate.value.toLowerCase().replace(/\s+/g, " ").trim();
    return value.includes(target) || target.includes(value);
  });
  return option ? option.optionId : null;
}

function isStockLikeGroup(group: StorefrontOptionGroup): boolean {
  if (isSidesGroup(group)) return false;
  const text = groupText(group);
  return ["stock", "coating", "finish", "paper"].some((token) =>
    text.includes(token)
  );
}

function assignSeedOption(
  groups: StorefrontOptionGroup[],
  selected: Record<string, number>,
  usedGroups: Set<string>,
  groupMatches: (group: StorefrontOptionGroup) => boolean,
  match: (group: StorefrontOptionGroup) => number | null
): void {
  const group = groups.find(
    (candidate) => !usedGroups.has(candidate.group) && groupMatches(candidate)
  );
  if (!group) return;
  const optionId = match(group);
  if (optionId == null) return;
  selected[group.group] = optionId;
  usedGroups.add(group.group);
}

/**
 * Maps a kit card's `size` / `sides` / `stock` labels onto our live product's
 * option ids. Returns `null` when none of the labels resolve, so the card
 * falls back to a plain product link.
 */
export function resolveConfigSeed(
  product: { optionGroups?: StorefrontOptionGroup[] | null },
  seed: CategorySeed
): Record<string, number> | null {
  const groups = (product.optionGroups ?? []).filter(
    (group) => !isQuantityGroup(group)
  );
  const selected: Record<string, number> = {};
  const usedGroups = new Set<string>();
  const { size, sides, stock } = seed;

  if (size) {
    assignSeedOption(groups, selected, usedGroups, isSizeGroup, (group) =>
      matchSizeOption(group, size)
    );
  }
  if (sides) {
    assignSeedOption(groups, selected, usedGroups, isSidesGroup, (group) =>
      matchSidesOption(group, sides)
    );
  }
  if (stock) {
    assignSeedOption(groups, selected, usedGroups, isStockLikeGroup, (group) =>
      matchStockOption(group, stock)
    );
  }

  return Object.keys(selected).length > 0 ? selected : null;
}
