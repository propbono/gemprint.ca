import { describe, expect, it } from "vitest";
import { productPriceCellLabel } from "./product-price-product-cell";

describe("productPriceCellLabel", () => {
  it("uses the populated product name, then the productName snapshot, then id", () => {
    expect(productPriceCellLabel({ id: 1, name: "Business Cards" })).toBe(
      "Business Cards"
    );
    expect(
      productPriceCellLabel(1, { productName: "Business Cards 14pt" })
    ).toBe("Business Cards 14pt");
    expect(productPriceCellLabel(7)).toBe("Product #7");
    expect(productPriceCellLabel(null)).toBe("Unknown product");
  });
});
