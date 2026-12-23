import { describe, expect, it } from "vitest";
import robots from "./robots";

describe("robots.txt", () => {
  it("allows the storefront and advertises the canonical sitemap", () => {
    const result = robots();
    expect(result.sitemap).toBe("https://gemprint.ca/sitemap.xml");
    const rules = Array.isArray(result.rules) ? result.rules[0] : result.rules;
    expect(rules.userAgent).toBe("*");
    expect(rules.allow).toBe("/");
  });

  it("disallows private and utility paths but keeps the catalogue crawlable", () => {
    const result = robots();
    const rules = Array.isArray(result.rules) ? result.rules[0] : result.rules;
    const disallow = Array.isArray(rules.disallow)
      ? rules.disallow
      : [rules.disallow];

    expect(disallow).toEqual(
      expect.arrayContaining([
        "/admin/",
        "/api/",
        "/account",
        "/cart",
        "/checkout",
      ])
    );
    for (const path of disallow) {
      expect("/print-products".startsWith(String(path))).toBe(false);
      expect("/print-products/business-cards".startsWith(String(path))).toBe(
        false
      );
    }
  });
});
