import { describe, expect, it } from "vitest";
import {
  type ReorderProductSource,
  buildReorderTemplates,
  reorderQuoteBody,
} from "./reorder";

const liveProduct: ReorderProductSource = {
  id: 1,
  name: "Business Cards — Current",
  slug: "current-cards",
  sinaLiteProductId: "sku-current",
  paperFinish: "14pt + AQ",
  image: "/images/old-product.jpg",
  shippingSurcharge: 5,
  minQuantity: 250,
  maxQuantity: 500,
  optionGroups: [
    {
      group: "size",
      label: "Size",
      values: [{ optionId: 4, value: "3.5 x 2" }],
    },
    {
      group: "Turnaround",
      label: "Turnaround",
      values: [{ optionId: 33, value: "2 - 3 Business Days" }],
    },
    {
      group: "qty",
      values: [
        { optionId: 9, value: "250" },
        { optionId: 12, value: "500" },
      ],
    },
  ],
  categorySlug: "business-cards",
  active: true,
};

const storedItem = {
  product: 1,
  quantity: 250,
  options: { optionIds: [4, 33], labels: ["Old Size", "Old Turnaround"] },
  designFee: 25,
};

describe("buildReorderTemplates", () => {
  it("builds lines from current product data, keeping quantity and design service", () => {
    const result = buildReorderTemplates([storedItem], [liveProduct]);

    expect(result.skipped).toBe(0);
    expect(result.lines).toHaveLength(1);
    const line = result.lines[0];
    expect(line).toMatchObject({
      productId: 1,
      productName: "Business Cards — Current",
      productHref: "/print-products/business-cards/current-cards",
      variantId: "sku-current",
      variantName: "14pt + AQ",
      optionIds: [4, 33],
      optionLabels: ["3.5 x 2", "2 - 3 Business Days"],
      options: { size: 4, Turnaround: 33 },
      categorySlug: "business-cards",
      shippingSurcharge: 5,
      quantity: 250,
      quantitySteps: [250, 500],
      turnaroundLabel: "2 - 3 Business Days",
      designService: true,
      designFee: 25,
    });
    // The old order's labels are not trusted; current labels are used.
    expect(line.optionLabels).not.toContain("Old Size");
    // No old price is carried on the template.
    expect("price" in line).toBe(false);
  });

  it("preserves designService false when the item had no design fee", () => {
    const result = buildReorderTemplates(
      [{ ...storedItem, designFee: 0 }],
      [liveProduct]
    );
    expect(result.lines[0].designService).toBe(false);
    expect(result.lines[0].designFee).toBeNull();
  });

  it("skips missing, inactive, invalid-option and invalid-quantity items and reports the count", () => {
    const result = buildReorderTemplates(
      [
        storedItem,
        // Missing product
        { ...storedItem, product: 999 },
        // Inactive product
        { ...storedItem, product: 2 },
        // Option no longer on the product
        {
          ...storedItem,
          options: { optionIds: [444], labels: ["Gone"] },
        },
        // Quantity break no longer exists
        { ...storedItem, quantity: 1000 },
        // Product without a category slug cannot resolve a product page
        { ...storedItem, product: 3 },
      ],
      [
        liveProduct,
        { ...liveProduct, id: 2, active: false },
        { ...liveProduct, id: 3, categorySlug: null },
      ]
    );

    expect(result.lines).toHaveLength(1);
    expect(result.lines[0].productId).toBe(1);
    expect(result.skipped).toBe(5);
  });

  it("skips an item when the stored option selection is incomplete", () => {
    const result = buildReorderTemplates(
      [{ ...storedItem, options: { optionIds: [4], labels: ["3.5 x 2"] } }],
      [liveProduct]
    );
    expect(result.lines).toHaveLength(0);
    expect(result.skipped).toBe(1);
  });

  it("carries the prior print-file id and display name, never the storage key", () => {
    const result = buildReorderTemplates(
      [
        {
          ...storedItem,
          printFile: {
            id: 42,
            displayName: "cards.pdf",
            filename: "print-files/private-key.pdf",
          } as never,
        },
      ],
      [liveProduct]
    );

    expect(result.lines[0]).toMatchObject({
      printFileId: 42,
      printFileName: "cards.pdf",
    });
    expect(JSON.stringify(result.lines[0])).not.toContain("private-key");
  });

  it("leaves artwork null when the item had no printFile", () => {
    const result = buildReorderTemplates([storedItem], [liveProduct]);
    expect(result.lines[0].printFileId).toBeNull();
    expect(result.lines[0].printFileName).toBeNull();
  });

  it("leaves artwork null for a deleted/unpopulated print-file relationship", () => {
    const missingRecord = buildReorderTemplates(
      [{ ...storedItem, printFile: 42 as never }],
      [liveProduct]
    );
    expect(missingRecord.lines[0].printFileId).toBeNull();
    expect(missingRecord.lines[0].printFileName).toBeNull();

    const deletedRecord = buildReorderTemplates(
      [{ ...storedItem, printFile: null }],
      [liveProduct]
    );
    expect(deletedRecord.lines[0].printFileId).toBeNull();
    expect(deletedRecord.lines[0].printFileName).toBeNull();
  });
});

describe("reorderQuoteBody", () => {
  it("sends only ids and quantity to the price endpoint (never a price)", () => {
    const [line] = buildReorderTemplates([storedItem], [liveProduct]).lines;
    const body = reorderQuoteBody(line);
    expect(body).toEqual({
      productId: 1,
      variantId: "sku-current",
      optionIds: [4, 33],
      quantity: 250,
    });
    expect(Object.keys(body).sort()).toEqual([
      "optionIds",
      "productId",
      "quantity",
      "variantId",
    ]);
  });
});
