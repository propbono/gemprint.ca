/**
 * Category-page editorial content from the designer's rebuild kit v2
 * (`.v0-cms/categories/*.md` + `components/category/category-page.tsx`).
 *
 * The kit's prototype product slugs (e.g. `classic-matte`) are NOT catalogue
 * SKUs, so `cardCopy` is keyed by our live Payload product slug instead: the
 * page renders the live catalogue products (with live `fromPrice`) and layers
 * the kit's product photo / description onto each matching SKU. Card links
 * are plain product URLs — no `?config=<JSON>` query is embedded — so the
 * configurator uses its default selections and the product route stays ISR.
 *
 * Copy for the kit categories is taken verbatim from the kit (category
 * eyebrows, descriptions, feature bands and product card descriptions) — no
 * new claims or prices. The door-hangers entry was authored in-repo in the
 * same voice (also no new claims or prices). Categories the kit does not cover
 * (ncr-forms, promotional-products, election-signs) fall back to the existing
 * repo constants on the page.
 */
export type CategoryCardCopy = {
  description: string;
  image?: string;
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
      },
      "business-cards-14pt-uv-high-gloss": {
        description: "Vivid colour with a polished, high-shine coating.",
        image: "/images/products/business-cards-flatlay.webp",
      },
      "business-cards-18pt-matte-silk-lamination": {
        description: "Extra-thick cards with a soft-touch, premium finish.",
        image: "/images/products/business-cards-detail.webp",
      },
      "business-cards-18pt-gloss-lamination": {
        description: "Vivid colour with a polished, high-shine coating.",
        image: "/images/products/business-cards-hand.webp",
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
      },
      "flyers-100lb-matte-finish": {
        description: "Compact handouts that are easy to distribute.",
        image: "/images/products/flyers.webp",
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
      },
      "postcards-14pt-matte-finish": {
        description: "Extra room for a photo, offer or event announcement.",
        image: "/images/products/postcards.webp",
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
      },
      "door-hangers-14pt-uv-high-gloss": {
        description:
          "Bold, ultra-glossy door hangers with vivid, protected colour.",
        image: "/images/products/door-hangers-14pt-uv-high-gloss.webp",
      },
      "door-hangers-14pt-matte-finish": {
        description:
          "A soft, non-glare matte finish for a clean, understated look.",
        image: "/images/products/door-hangers-14pt-matte-finish.webp",
      },
      "door-hangers-13pt-enviro-uncoated": {
        description:
          "An eco-friendly uncoated stock with a natural, tactile feel.",
        image: "/images/products/door-hangers-13pt-enviro-uncoated.webp",
      },
    },
  },
};

/** Kit content for a category slug, or null when the kit does not cover it. */
export function getCategoryContent(slug: string): CategoryContent | null {
  return CATEGORY_CONTENT[slug] ?? null;
}
