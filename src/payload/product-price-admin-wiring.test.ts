import { ProductPrices } from "@/collections/ProductPrices";
import { Products } from "@/collections/Products";
import { describe, expect, it } from "vitest";

describe("admin Prices view wiring", () => {
  it("registers the Prices document view tab on Products", () => {
    const views = (
      Products.admin?.components?.views as
        | { edit?: Record<string, unknown> }
        | undefined
    )?.edit;
    expect(views?.prices).toMatchObject({
      path: "/prices",
      Component: "@/components/admin/ProductPricesView#ProductPricesView",
      tab: { label: "Prices", href: "/prices" },
    });
  });

  it("hides the standalone Product Prices admin list while keeping the collection", () => {
    expect(ProductPrices.admin?.hidden).toBe(true);
    expect(ProductPrices.slug).toBe("product-prices");
  });

  it("registers the admin price endpoints on ProductPrices", () => {
    const endpoints = Array.isArray(ProductPrices.endpoints)
      ? ProductPrices.endpoints
      : [];
    const paths = endpoints.map(
      (endpoint) => `${endpoint.method.toUpperCase()} ${endpoint.path}`
    );
    expect(paths).toEqual(
      expect.arrayContaining([
        "POST /sync-current",
        "POST /price-setup",
        "POST /product-rows",
      ])
    );
    expect(paths).not.toContain("POST /apply-price-setup");
  });
});
