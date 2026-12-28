// @vitest-environment node
import { existsSync, readFileSync, statSync } from "node:fs";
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

  it("gives each 16pt product its own dedicated photography", () => {
    expect(
      galleryImagesFor({
        slug: "business-cards-16pt-aq",
        categorySlug: "business-cards",
      })
    ).toEqual([
      "/images/products/business-cards-16pt-aq.webp",
      "/images/products/business-cards-16pt-aq-detail.webp",
    ]);
    expect(
      galleryImagesFor({
        slug: "business-cards-16pt-uv",
        categorySlug: "business-cards",
      })
    ).toEqual([
      "/images/products/business-cards-16pt-uv.webp",
      "/images/products/business-cards-16pt-uv-detail.webp",
    ]);
  });

  it("leaves the 14pt business cards on the original category gallery", () => {
    const categoryGallery = [
      "/images/products/business-cards.webp",
      "/images/products/business-cards-flatlay.webp",
      "/images/products/business-cards-hand.webp",
      "/images/products/business-cards-detail.webp",
    ];
    for (const slug of [
      "business-cards-14pt-aq",
      "business-cards-14pt-uv-high-gloss",
    ]) {
      expect(
        galleryImagesFor({ slug, categorySlug: "business-cards" })
      ).toEqual(categoryGallery);
    }
  });

  it("never shares an image between the 16pt products and the 14pt gallery", () => {
    const legacy = new Set(
      galleryImagesFor({ categorySlug: "business-cards" })
    );
    for (const slug of ["business-cards-16pt-aq", "business-cards-16pt-uv"]) {
      const gallery = galleryImagesFor({
        slug,
        categorySlug: "business-cards",
      });
      expect(gallery.length).toBeGreaterThan(0);
      for (const image of gallery) {
        expect(legacy.has(image)).toBe(false);
      }
    }
    const aq = galleryImagesFor({
      slug: "business-cards-16pt-aq",
      categorySlug: "business-cards",
    });
    const uv = galleryImagesFor({
      slug: "business-cards-16pt-uv",
      categorySlug: "business-cards",
    });
    expect(aq.some((image) => uv.includes(image))).toBe(false);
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
    expect(
      primaryImageFor({
        slug: "business-cards-16pt-aq",
        categorySlug: "business-cards",
      })
    ).toBe("/images/products/business-cards-16pt-aq.webp");
    expect(
      primaryImageFor({
        slug: "business-cards-16pt-uv",
        categorySlug: "business-cards",
      })
    ).toBe("/images/products/business-cards-16pt-uv.webp");
    expect(
      primaryImageFor({
        slug: "business-cards-14pt-aq",
        categorySlug: "business-cards",
      })
    ).toBe("/images/products/business-cards.webp");
    expect(
      primaryImageFor({
        slug: "business-cards-14pt-uv-high-gloss",
        categorySlug: "business-cards",
      })
    ).toBe("/images/products/business-cards.webp");
    expect(primaryImageFor({ categorySlug: "nope", image: "/x.webp" })).toBe(
      "/x.webp"
    );
    expect(primaryImageFor({ categorySlug: "nope" })).toBeNull();
  });

  it("seeds product-level photography ahead of the category photo", () => {
    expect(seedImageFor("banners-signage", "banners-13oz-matte-vinyl")).toBe(
      "/images/products/vinyl-banners.webp"
    );
    expect(seedImageFor("business-cards", "business-cards-16pt-aq")).toBe(
      "/images/products/business-cards-16pt-aq.webp"
    );
    expect(seedImageFor("business-cards", "business-cards-16pt-uv")).toBe(
      "/images/products/business-cards-16pt-uv.webp"
    );
    expect(seedImageFor("business-cards", "business-cards-14pt-aq")).toBe(
      "/images/products/business-cards.webp"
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

/** Reads intrinsic pixel dimensions straight from a WebP file header. */
function webpSize(file: string) {
  const buf = readFileSync(file);
  const fourcc = buf.toString("ascii", 12, 16);
  if (fourcc === "VP8X") {
    return {
      width: 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16)),
      height: 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16)),
    };
  }
  if (fourcc === "VP8 ") {
    return {
      width: buf.readUInt16LE(26) & 0x3fff,
      height: buf.readUInt16LE(28) & 0x3fff,
    };
  }
  throw new Error(`unsupported WebP chunk ${fourcc} in ${file}`);
}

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

  it("maps the 16pt business cards onto their own new 1024px photography", () => {
    const seen = new Set<string>();
    for (const slug of ["business-cards-16pt-aq", "business-cards-16pt-uv"]) {
      const gallery = galleryImagesFor({
        slug,
        categorySlug: "business-cards",
      });
      expect(gallery.length).toBeGreaterThan(0);
      expect(primaryImageFor({ slug, categorySlug: "business-cards" })).toBe(
        gallery[0]
      );
      for (const image of gallery) {
        expect(image).toMatch(
          new RegExp(`^/images/products/${slug}(-detail)?\\.webp$`)
        );
        expect(seen.has(image)).toBe(false);
        seen.add(image);
        expect(imageSizeFor(image)).toEqual({ width: 1024, height: 1024 });
      }
    }
  });

  it("ships the 16pt images as real 1024x1024 WebP files", () => {
    for (const slug of ["business-cards-16pt-aq", "business-cards-16pt-uv"]) {
      const gallery = galleryImagesFor({
        slug,
        categorySlug: "business-cards",
      });
      expect(gallery.length).toBeGreaterThanOrEqual(2);
      for (const image of gallery) {
        const file = resolve(process.cwd(), "public", image.slice(1));
        expect(existsSync(file), `${image} missing`).toBe(true);
        expect(webpSize(file), `${image} dimensions`).toEqual({
          width: 1024,
          height: 1024,
        });
      }
    }
  });

  it("ships a distinct 1024x1024 WebP photo for every door-hanger product", () => {
    const slugs = [
      "door-hangers-14pt-aq",
      "door-hangers-14pt-uv-high-gloss",
      "door-hangers-14pt-matte-finish",
      "door-hangers-13pt-enviro-uncoated",
    ];
    const seen = new Set<string>();
    for (const slug of slugs) {
      const gallery = galleryImagesFor({ slug, categorySlug: "door-hangers" });
      expect(gallery).toEqual([`/images/products/${slug}.webp`]);
      for (const image of gallery) {
        expect(seen.has(image)).toBe(false);
        seen.add(image);
        const file = resolve(process.cwd(), "public", image.slice(1));
        expect(existsSync(file), `${image} missing`).toBe(true);
        expect(webpSize(file), `${image} dimensions`).toEqual({
          width: 1024,
          height: 1024,
        });
        expect(
          statSync(file).size,
          `${image} looks like a placeholder`
        ).toBeGreaterThan(20_000);
      }
    }
  });

  it("maps the door-hangers category card to the new category photography", () => {
    expect(categoryCardImageFor("door-hangers")).toBe(
      "/images/categories/category-door-hangers.webp"
    );
    expect(primaryImageFor({ categorySlug: "door-hangers" })).toBe(
      "/images/categories/category-door-hangers.webp"
    );
  });

  it("ships the door-hangers category hero and card as 1152x864 WebP photos", () => {
    for (const image of [
      "/images/categories/category-door-hangers.webp",
      "/images/category-door-hangers.webp",
    ]) {
      const file = resolve(process.cwd(), "public", image.slice(1));
      expect(existsSync(file), `${image} missing`).toBe(true);
      expect(webpSize(file), `${image} dimensions`).toEqual({
        width: 1152,
        height: 864,
      });
      expect(
        statSync(file).size,
        `${image} looks like a placeholder`
      ).toBeGreaterThan(20_000);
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
