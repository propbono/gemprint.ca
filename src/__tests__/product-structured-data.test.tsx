import ProductPage from "@/app/(public)/print-products/[category]/[product]/page";
import { DEFAULT_SHIPPING_PRICING } from "@/lib/checkout";
import { getActiveProductBySlug, getPricing } from "@/lib/payload-data";
import {
  absoluteHttpsUrl,
  merchantReturnPolicy,
  productDescriptionFor,
  productJsonLd,
  productShippingDetails,
} from "@/lib/product-structured-data";
import type { Product } from "@/payload-types";
import { render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/payload-data", () => ({
  getActiveProductBySlug: vi.fn(),
  getActiveCategories: vi.fn(async () => []),
  getActiveProducts: vi.fn(async () => []),
  getActiveProductsByCategory: vi.fn(async () => []),
  getPricing: vi.fn(),
  getProductPriceRowsForProducts: vi.fn(async () => new Map()),
}));

vi.mock("@/components/product-configurator/product-configurator", () => ({
  ProductConfigurator: () => null,
}));

const baseProduct = {
  id: 1,
  name: "Business Cards",
  slug: "business-cards",
  sinaLiteProductId: "2",
  basePrice: 19,
  minQuantity: 250,
  maxQuantity: 500,
  markup: null,
  optionGroups: [],
  category: { id: 1, slug: "business-cards", name: "Business Cards" },
  image: "/images/products/business-cards.webp",
  description: "Premium 14pt business cards, printed in Toronto.",
} as unknown as Product;

async function renderProductPage(product: Product) {
  vi.mocked(getActiveProductBySlug).mockResolvedValue(product);
  const element = await ProductPage({
    params: Promise.resolve({
      category:
        (product.category as { slug?: string } | null)?.slug ??
        "business-cards",
      product: product.slug ?? "business-cards",
    }),
    searchParams: Promise.resolve({}),
  });
  render(element);
  const script = document.querySelector("script#schema-product");
  expect(script).toBeTruthy();
  return JSON.parse(script?.textContent ?? "{}") as Record<string, unknown>;
}

describe("ProductPage Product JSON-LD", () => {
  beforeEach(() => {
    vi.mocked(getPricing).mockResolvedValue(null);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("emits an absolute https image URL from a relative product image", async () => {
    const ld = await renderProductPage(baseProduct);
    expect(ld["@type"]).toBe("Product");
    expect(ld.image).toBe(
      "https://gemprint.ca/images/products/business-cards.webp"
    );
    expect(String(ld.image)).toMatch(/^https:\/\//);
  });

  it("falls back to the kit gallery image when product.image is null", async () => {
    const ld = await renderProductPage({
      ...baseProduct,
      image: null,
    } as unknown as Product);
    expect(ld.image).toBe(
      "https://gemprint.ca/images/products/business-cards.webp"
    );
  });

  it("emits a generated image when category gallery and product image are both absent", async () => {
    const ld = await renderProductPage({
      ...baseProduct,
      slug: "custom-product",
      category: { id: 9, slug: "custom", name: "Custom" },
      image: null,
    } as unknown as Product);
    expect(typeof ld.image).toBe("string");
    expect(String(ld.image)).toMatch(/^https:\/\/gemprint\.ca\/api\/og\?/);
  });

  it("keeps an already-absolute image URL when no kit gallery overrides it", async () => {
    const ld = await renderProductPage({
      ...baseProduct,
      slug: "custom-product",
      category: { id: 9, slug: "custom", name: "Custom" },
      image: "https://cdn.gemprint.ca/products/cards.webp",
    } as unknown as Product);
    expect(ld.image).toBe("https://cdn.gemprint.ca/products/cards.webp");
  });

  it("emits a non-empty description when product.description is empty", async () => {
    const ld = await renderProductPage({
      ...baseProduct,
      description: "",
    } as unknown as Product);
    expect(typeof ld.description).toBe("string");
    expect(String(ld.description).trim().length).toBeGreaterThan(0);
    expect(String(ld.description)).toContain("Business Cards");
  });

  it("emits a non-empty description when product.description is whitespace", async () => {
    const ld = await renderProductPage({
      ...baseProduct,
      description: "   \n\t ",
    } as unknown as Product);
    expect(String(ld.description).trim().length).toBeGreaterThan(0);
  });

  it("trims a real product description", async () => {
    const ld = await renderProductPage({
      ...baseProduct,
      description: "  Premium 14pt business cards.  ",
    } as unknown as Product);
    expect(ld.description).toBe("Premium 14pt business cards.");
  });

  it("emits the merchant return policy on the offer alongside shipping details", async () => {
    const ld = await renderProductPage(baseProduct);
    const offers = ld.offers as Record<string, unknown>;
    expect(offers["@type"]).toBe("Offer");
    expect(typeof offers.price).toBe("number");
    expect(Number(offers.price)).toBeGreaterThan(0);
    expect(offers.priceCurrency).toBe("CAD");
    expect(offers.availability).toBe("https://schema.org/InStock");
    expect(offers.url).toBe(
      "https://gemprint.ca/print-products/business-cards/business-cards"
    );
    const shippingDetails = offers.shippingDetails as Record<string, unknown>[];
    expect(Array.isArray(shippingDetails)).toBe(true);
    const rates = shippingDetails.map(
      (entry) => (entry.shippingRate as { value: string }).value
    );
    expect(rates).toContain(
      DEFAULT_SHIPPING_PRICING.shippingFlatRateGTA.toFixed(2)
    );
    expect(rates).toContain(
      DEFAULT_SHIPPING_PRICING.shippingFlatRateOntario.toFixed(2)
    );
    expect(rates).toContain(
      DEFAULT_SHIPPING_PRICING.shippingFlatRateOutsideOntario.toFixed(2)
    );
    for (const entry of shippingDetails) {
      const destination = entry.shippingDestination as Record<string, unknown>;
      expect(destination["@type"]).toBe("DefinedRegion");
      expect(destination.addressCountry).toBe("CA");
      expect(typeof destination.postalCodePrefix).toBe("string");
    }
    expect(offers.hasMerchantReturnPolicy).toEqual({
      "@type": "MerchantReturnPolicy",
      applicableCountry: "CA",
      returnPolicyCategory: "https://schema.org/MerchantReturnNotPermitted",
      merchantReturnLink: "https://gemprint.ca/return-refund-policy",
    });
  });

  it("does not fabricate ratings or reviews", async () => {
    const ld = await renderProductPage(baseProduct);
    expect(ld.aggregateRating).toBeUndefined();
    expect(ld.review).toBeUndefined();
    const serialized = JSON.stringify(ld);
    expect(serialized).not.toContain("aggregateRating");
    expect(serialized).not.toContain("ratingValue");
  });
});

describe("product structured data helpers", () => {
  it("emits the exact merchant return policy for Canada", () => {
    expect(merchantReturnPolicy()).toEqual({
      "@type": "MerchantReturnPolicy",
      applicableCountry: "CA",
      returnPolicyCategory: "https://schema.org/MerchantReturnNotPermitted",
      merchantReturnLink: "https://gemprint.ca/return-refund-policy",
    });
  });

  it("resolves relative paths to absolute https URLs and keeps absolute ones", () => {
    expect(absoluteHttpsUrl("/images/products/a.webp")).toBe(
      "https://gemprint.ca/images/products/a.webp"
    );
    expect(absoluteHttpsUrl("https://cdn.example.com/a.webp")).toBe(
      "https://cdn.example.com/a.webp"
    );
    expect(absoluteHttpsUrl("http://cdn.example.com/a.webp")).toBe(
      "https://cdn.example.com/a.webp"
    );
    expect(absoluteHttpsUrl("")).toBeNull();
    expect(absoluteHttpsUrl("   ")).toBeNull();
    expect(absoluteHttpsUrl(null)).toBeNull();
    expect(absoluteHttpsUrl("data:image/png;base64,abc")).toBeNull();
  });

  it("always returns a non-empty trimmed description", () => {
    expect(
      productDescriptionFor({ name: "Flyers", description: "  " })
    ).toContain("Flyers");
    expect(
      productDescriptionFor({ name: "Flyers", description: "  Full colour  " })
    ).toBe("Full colour");
    expect(productDescriptionFor({ name: "Flyers", description: null })).toBe(
      productDescriptionFor({ name: "Flyers", description: "" })
    );
  });

  it("emits every checkout shipping band from the shared pricing", () => {
    const details = productShippingDetails();
    const byPrefix = new Map(
      details.map((entry) => [
        (entry.shippingDestination as { postalCodePrefix: string })
          .postalCodePrefix,
        entry,
      ])
    );

    expect(details).toHaveLength(18);
    for (const entry of details) {
      expect(entry["@type"]).toBe("OfferShippingDetails");
      const destination = entry.shippingDestination as Record<string, unknown>;
      expect(destination["@type"]).toBe("DefinedRegion");
      expect(destination.addressCountry).toBe("CA");
      expect(entry.shippingRate).toEqual({
        "@type": "MonetaryAmount",
        value: expect.any(String),
        currency: "CAD",
      });
    }

    for (const prefix of ["L", "M"]) {
      expect(byPrefix.get(prefix)?.shippingRate.value).toBe(
        DEFAULT_SHIPPING_PRICING.shippingFlatRateGTA.toFixed(2)
      );
    }
    for (const prefix of ["K", "N", "P"]) {
      expect(byPrefix.get(prefix)?.shippingRate.value).toBe(
        DEFAULT_SHIPPING_PRICING.shippingFlatRateOntario.toFixed(2)
      );
    }
    for (const prefix of [
      "A",
      "B",
      "C",
      "E",
      "G",
      "H",
      "J",
      "R",
      "S",
      "T",
      "V",
      "X",
      "Y",
    ]) {
      expect(byPrefix.get(prefix)?.shippingRate.value).toBe(
        DEFAULT_SHIPPING_PRICING.shippingFlatRateOutsideOntario.toFixed(2)
      );
    }
  });

  it("omits offers when there is no from price and never omits image", () => {
    const ld = productJsonLd({
      name: "Flyers",
      description: "",
      image: "/images/products/flyers.webp",
      fromPrice: null,
      productUrl: "https://gemprint.ca/print-products/flyers/flyers",
    });
    expect(ld.offers).toBeUndefined();
    expect(ld.image).toBe("https://gemprint.ca/images/products/flyers.webp");
    expect(ld.description.trim().length).toBeGreaterThan(0);
  });

  it("always emits an absolute https image when the product image is null", () => {
    const ld = productJsonLd({
      name: "Custom Print",
      description: "",
      image: null,
      fromPrice: 49,
      productUrl: "https://gemprint.ca/print-products/custom/custom-print",
    });
    expect(typeof ld.image).toBe("string");
    expect(String(ld.image)).toMatch(/^https:\/\/gemprint\.ca\/api\/og\?/);
  });
});
