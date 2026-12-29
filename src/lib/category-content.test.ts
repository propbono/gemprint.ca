import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CATEGORY_CONTENT, getCategoryContent } from "./category-content";

describe("getCategoryContent", () => {
  it("covers the seven kit categories with a hero banner that exists on disk", () => {
    for (const [slug, content] of Object.entries(CATEGORY_CONTENT)) {
      expect(content.title.length).toBeGreaterThan(0);
      expect(content.eyebrow.length).toBeGreaterThan(0);
      expect(content.description.length).toBeGreaterThan(0);
      expect(content.featureTitle.length).toBeGreaterThan(0);
      expect(content.featureDescription.length).toBeGreaterThan(0);
      expect(
        existsSync(join(process.cwd(), "public", content.heroImage)),
        `${slug} hero ${content.heroImage}`
      ).toBe(true);
      for (const copy of Object.values(content.cardCopy ?? {})) {
        if (copy.image) {
          expect(
            existsSync(join(process.cwd(), "public", copy.image)),
            `${slug} card image ${copy.image}`
          ).toBe(true);
        }
      }
    }
    expect(Object.keys(CATEGORY_CONTENT)).toHaveLength(7);
  });

  it("returns null for categories the kit does not cover", () => {
    expect(getCategoryContent("ncr-forms")).toBeNull();
    expect(getCategoryContent("promotional-products")).toBeNull();
  });
});
