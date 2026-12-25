// @vitest-environment node
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { buildSeedPlan, loadSnapshot } from "@/payload/product-seed.mjs";
import { describe, expect, it } from "vitest";
import {
  CATEGORY_IMAGES,
  PRODUCT_IMAGES,
  categoryCardImageFor,
  galleryImagesFor,
  imageSizeFor,
  primaryImageFor,
  seedImageFor,
} from "./product-images";

describe("galleryImagesFor", () => {
  it("uses the rebuild-kit photography for a launch category", () => {
    expect(
      galleryImagesFor({
        slug: "business-cards-14pt-aq",
        categorySlug: "business-cards",
        image: "/images/business-cards/old-photo.webp",
      })
    ).toEqual([
      "/images/products/business-cards.webp",
      "/images/products/business-cards-flatlay.webp",
      "/images/products/business-cards-hand.webp",
      "/images/products/business-cards-detail.webp",
    ]);
  });

  it("reuses the business-cards gallery for both 16pt products", () => {
    const expected = [
      "/images/products/business-cards.webp",
      "/images/products/business-cards-flatlay.webp",
      "/images/products/business-cards-hand.webp",
      "/images/products/business-cards-detail.webp",
    ];
    for (const slug of ["business-cards-16pt-aq", "business-cards-16pt-uv"]) {
      expect(
        galleryImagesFor({ slug, categorySlug: "business-cards" })
      ).toEqual(expected);
    }
  });

  it("never falls back to a stale or missing product image", () => {
    const withOld = galleryImagesFor({
      slug: "ncr-forms-20lb-uncoated",
      categorySlug: "ncr-forms",
      image: "/images/ncr-forms/ncr-invoices_1.webp",
    });
    const withMissing = galleryImagesFor({
      slug: "ncr-forms-20lb-uncoated",
      categorySlug: "ncr-forms",
      image: null,
    });
    expect(withOld).toEqual(withMissing);
    expect(withOld[0]).toBe("/images/products/ncr-forms.webp");
    expect(withOld).toContain("/images/products/ncr-forms-detail.webp");
  });

  it("prefers product-level photography over the category gallery", () => {
    expect(
      galleryImagesFor({
        slug: "banners-13oz-matte-vinyl",
        categorySlug: "banners-signage",
      })
    ).toEqual(["/images/products/vinyl-banners.webp"]);
    // The pull-up banner SKU keeps the kit v2 banner photo (a pull-up).
    expect(
      galleryImagesFor({
        slug: "pull-up-banners-13oz-matte-vinyl-silverbase",
        categorySlug: "banners-signage",
      })
    ).toEqual(["/images/categories/category-banners.webp"]);
    // The yard-sign SKU keeps the lawn-signs photo as its primary, even
    // though the real-estate category gallery leads with the category tile.
    expect(
      galleryImagesFor({
        slug: "4mm-coroplast-yard-signs",
        categorySlug: "real-estate-signs",
      })
    ).toEqual([
      "/images/products/lawn-signs.webp",
      "/images/categories/category-real-estate-signs.webp",
    ]);
  });

  it("falls back to the product image for categories the kit has no photo for", () => {
    expect(
      galleryImagesFor({
        slug: "some-other-product",
        categorySlug: "unmapped-category",
        image: "/images/other.webp",
      })
    ).toEqual(["/images/other.webp"]);
    expect(galleryImagesFor({ categorySlug: "unmapped-category" })).toEqual([]);
  });

  it("drops empty values and duplicates", () => {
    expect(
      galleryImagesFor({
        slug: null,
        categorySlug: null,
        image: "/images/other.webp",
      })
    ).toEqual(["/images/other.webp"]);
    expect(galleryImagesFor({ image: "" })).toEqual([]);
  });
});

describe("categoryCardImageFor", () => {
  it("uses the kit v2 category tile photography", () => {
    expect(categoryCardImageFor("business-cards")).toBe(
      "/images/categories/category-business-cards.webp"
    );
    expect(categoryCardImageFor("ncr-forms")).toBe(
      "/images/products/ncr-forms.webp"
    );
  });

  it("falls back to null for an unknown category", () => {
    expect(categoryCardImageFor("nope")).toBeNull();
    expect(categoryCardImageFor(null)).toBeNull();
  });
});

describe("imageSizeFor", () => {
  it("returns the intrinsic dimensions for product and category kit photos", () => {
    expect(imageSizeFor("/images/products/business-cards.webp")).toEqual({
      width: 1024,
      height: 1024,
    });
    expect(
      imageSizeFor("/images/categories/category-real-estate-signs.webp")
    ).toEqual({ width: 1152, height: 864 });
  });

  it("returns null for unknown or missing sources", () => {
    expect(imageSizeFor("/images/other.webp")).toBeNull();
    expect(imageSizeFor("https://example.com/photo.webp")).toBeNull();
    expect(imageSizeFor(null)).toBeNull();
    expect(imageSizeFor(undefined)).toBeNull();
  });
});

describe("primaryImageFor / seedImageFor", () => {
  it("resolves the first gallery image as the primary image", () => {
    expect(
      primaryImageFor({
        slug: "flyers-100lb-gloss-text",
        categorySlug: "flyers",
      })
    ).toBe("/images/products/flyers.webp");
    expect(primaryImageFor({ categorySlug: "nope", image: "/x.webp" })).toBe(
      "/x.webp"
    );
    expect(primaryImageFor({ categorySlug: "nope" })).toBeNull();
  });

  it("seeds product-level photography ahead of the category photo", () => {
    expect(seedImageFor("banners-signage", "banners-13oz-matte-vinyl")).toBe(
      "/images/products/vinyl-banners.webp"
    );
    expect(seedImageFor("banners-signage", "unknown-sku")).toBe(
      "/images/categories/category-banners.webp"
    );
    expect(seedImageFor("nope", "unknown-sku", "/existing.webp")).toBe(
      "/existing.webp"
    );
    expect(seedImageFor("nope", "unknown-sku")).toBeUndefined();
  });
});

describe("kit photography coverage", () => {
  const plan = buildSeedPlan(loadSnapshot());

  it("maps every seeded launch product to rebuild-kit photography", () => {
    for (const product of plan.products) {
      const categorySlug = product.categorySlug;
      expect(
        seedImageFor(categorySlug, product.slug),
        `no kit image for ${product.slug}`
      ).toMatch(/^\/images\/(products|categories)\//);
      expect(product.data.image).toBe(seedImageFor(categorySlug, product.slug));
    }
  });

  it("every mapped image exists on disk", () => {
    const mapped = new Set([
      ...Object.values(CATEGORY_IMAGES),
      ...Object.values(PRODUCT_IMAGES),
      ...plan.categories.map(
        (category) => categoryCardImageFor(category.slug) ?? ""
      ),
      ...plan.products.flatMap((product) =>
        galleryImagesFor({
          slug: product.slug,
          categorySlug: product.categorySlug,
        })
      ),
    ]);
    for (const image of mapped) {
      expect(existsSync(resolve(process.cwd(), "public", image.slice(1)))).toBe(
        true
      );
    }
  });
});
