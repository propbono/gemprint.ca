import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CATEGORY_CONTENT,
  getCategoryContent,
  resolveConfigSeed,
} from "./category-content";
import type { StorefrontOptionGroup } from "./storefront";

const optionGroups: StorefrontOptionGroup[] = [
  {
    group: "size",
    label: "Size",
    values: [
      { optionId: 542, value: "3.5 x 1.75" },
      { optionId: 4, value: "3.5 x 2" },
    ],
  },
  {
    group: "Stock",
    label: "Sides",
    values: [
      { optionId: 7, value: "14PT Printed 2 Sides (4/4)" },
      { optionId: 8, value: "14PT Printed 1 Side (4/0)" },
    ],
  },
  {
    group: "Coating",
    label: "Coating",
    values: [{ optionId: 11, value: "Gloss AQ" }],
  },
  {
    group: "qty",
    values: [{ optionId: 9, value: "250" }],
  },
];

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

describe("resolveConfigSeed", () => {
  it("maps the kit size and sides labels to live option ids", () => {
    expect(
      resolveConfigSeed(
        { optionGroups },
        {
          size: "3.5 × 2 in",
          stock: "16pt Matte",
          sides: "Front & back",
        }
      )
    ).toEqual({ size: 4, Stock: 7 });
  });

  it("maps a front-only seed to the one-sided option", () => {
    expect(
      resolveConfigSeed({ optionGroups }, { sides: "Front only" })
    ).toEqual({ Stock: 8 });
  });

  it("matches a rotated size label (5.5 × 8.5 in → 8.5 x 5.5)", () => {
    expect(
      resolveConfigSeed(
        {
          optionGroups: [
            {
              group: "size",
              label: "Size",
              values: [{ optionId: 21, value: "8.5 x 5.5" }],
            },
          ],
        },
        { size: "5.5 × 8.5 in" }
      )
    ).toEqual({ size: 21 });
  });

  it("returns null when nothing maps so the card falls back to a plain link", () => {
    expect(
      resolveConfigSeed(
        { optionGroups },
        { size: "2 × 2 in", stock: "32pt Silk", sides: "Both edges" }
      )
    ).toBeNull();
  });
});
