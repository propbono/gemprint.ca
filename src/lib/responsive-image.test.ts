import { describe, expect, it } from "vitest";
import { RESPONSIVE_WIDTHS, responsiveImage } from "./responsive-image";

describe("responsiveImage", () => {
  it("builds a srcSet for product card photography", () => {
    expect(
      responsiveImage("/images/products/business-cards-16pt-aq.webp")
    ).toEqual({
      src: "/images/products/business-cards-16pt-aq.webp",
      srcSet:
        "/images/products/business-cards-16pt-aq-160.webp 160w, " +
        "/images/products/business-cards-16pt-aq-240.webp 240w, " +
        "/images/products/business-cards-16pt-aq-400.webp 400w, " +
        "/images/products/business-cards-16pt-aq-600.webp 600w, " +
        "/images/products/business-cards-16pt-aq-800.webp 800w, " +
        "/images/products/business-cards-16pt-aq.webp 1024w",
    });
  });

  it("uses the 1152px intrinsic width for category photography", () => {
    const result = responsiveImage(
      "/images/categories/category-business-cards.webp"
    );
    expect(result.srcSet).toContain(
      "/images/categories/category-business-cards-160.webp 160w"
    );
    expect(result.srcSet).toContain(
      "/images/categories/category-business-cards-240.webp 240w"
    );
    expect(result.srcSet).toContain(
      "/images/categories/category-business-cards-400.webp 400w"
    );
    expect(result.srcSet).toContain(
      "/images/categories/category-business-cards-600.webp 600w"
    );
    expect(result.srcSet).toContain(
      "/images/categories/category-business-cards-800.webp 800w"
    );
    expect(
      result.srcSet?.endsWith(
        "/images/categories/category-business-cards.webp 1152w"
      )
    ).toBe(true);
  });

  it("leaves hero banners, non-webp and remote URLs untouched", () => {
    for (const src of [
      "/images/category-business-cards.webp",
      "/images/hero.webp",
      "/images/products/business-cards.jpg",
      "https://cdn.example.com/images/products/x.webp",
      "/images/products/business-cards-16pt-aq-400.webp",
    ]) {
      expect(responsiveImage(src)).toEqual({ src });
    }
  });

  it("only advertises generated widths below the intrinsic size", () => {
    expect(RESPONSIVE_WIDTHS.every((width) => width < 1024)).toBe(true);
    expect(RESPONSIVE_WIDTHS).toEqual([160, 240, 400, 600, 800]);
  });
});
