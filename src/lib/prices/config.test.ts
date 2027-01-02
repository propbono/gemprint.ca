import { ProductPrices } from "@/collections/ProductPrices";
import { Pricing } from "@/globals/Pricing";
import { isAdminOrOperator } from "@/payload/access";
import { describe, expect, it, vi } from "vitest";

type FieldLike = {
  name?: string;
  type?: string;
  required?: boolean;
  defaultValue?: unknown;
  options?: { value?: string }[];
  admin?: {
    readOnly?: boolean;
    hidden?: boolean;
    disabled?: boolean;
    description?: string;
    components?: { Field?: unknown };
  };
  fields?: FieldLike[];
};

function fieldNamed(config: { fields?: unknown[] }, name: string) {
  const match = (config.fields as FieldLike[] | undefined)?.find(
    (field) => field.name === name
  );
  if (!match) throw new Error(`missing field ${name}`);
  return match;
}

describe("Pricing global refresh settings", () => {
  it("keeps the 1 / 3 / 7 day cadence field but disables editing it in admin", () => {
    const field = fieldNamed(Pricing, "priceRefreshDays");
    expect(field.type).toBe("select");
    expect(field.required).toBe(true);
    expect(field.defaultValue).toBe("1");
    expect(field.options?.map((option) => option.value)).toEqual([
      "1",
      "3",
      "7",
    ]);
    expect(field.admin?.disabled).toBe(true);
  });

  it("hides and keeps readonly the refresh bookkeeping fields in admin", () => {
    for (const name of [
      "lastPriceRefreshAt",
      "lastPriceRefreshSummary",
      "priceRefreshCursor",
      "priceFromCursor",
    ]) {
      expect(fieldNamed(Pricing, name).admin?.readOnly).toBe(true);
      expect(fieldNamed(Pricing, name).admin?.hidden).toBe(true);
    }
  });

  it("keeps the existing pricing fields intact", () => {
    for (const name of [
      "defaultMarkup",
      "shippingFlatRateGTA",
      "shippingFlatRateOntario",
      "shippingFlatRateOutsideOntario",
      "freeShippingThreshold",
      "shippingNote",
    ]) {
      expect(fieldNamed(Pricing, name)).toBeTruthy();
    }
  });

  it("exposes the outside-Ontario flat rate defaulting to $75", () => {
    const field = fieldNamed(Pricing, "shippingFlatRateOutsideOntario");
    expect(field.type).toBe("number");
    expect(field.required).toBe(true);
    expect(field.defaultValue).toBe(75);
    expect(field.admin?.description).toBe(
      "Flat shipping cost (CAD) for Canadian addresses outside Ontario."
    );
  });
});

describe("ProductPrices collection", () => {
  const adminReq = {
    req: { user: { collection: "users", role: "operator" } },
  } as never;
  const customerReq = {
    req: { user: { collection: "customers" } },
  } as never;

  it("is admin/operator only for every operation", () => {
    for (const op of ["read", "create", "update", "delete"] as const) {
      const access = ProductPrices.access?.[op] as (
        args: never
      ) => boolean | Promise<boolean>;
      expect(access(adminReq)).toBe(true);
      expect(access(customerReq)).toBe(false);
    }
    expect(ProductPrices.access?.read).toBe(isAdminOrOperator);
  });

  it("exposes the readable, searchable price fields with custom read-only displays", () => {
    for (const name of [
      "product",
      "productName",
      "key",
      "optionIds",
      "optionLabels",
      "displayLabel",
      "basePrice",
      "markupOverride",
      "priceOverride",
      "manuallyEdited",
      "fetchedAt",
      "syncCurrentPrice",
    ]) {
      expect(fieldNamed(ProductPrices, name)).toBeTruthy();
    }
    expect(fieldNamed(ProductPrices, "optionLabels").type).toBe("json");
    expect(fieldNamed(ProductPrices, "displayLabel").type).toBe("text");
    expect(fieldNamed(ProductPrices, "optionLabels").admin?.readOnly).toBe(
      true
    );
    expect(fieldNamed(ProductPrices, "optionIds").admin?.readOnly).toBe(true);
    expect(fieldNamed(ProductPrices, "displayLabel").admin?.readOnly).toBe(
      true
    );
    expect(fieldNamed(ProductPrices, "productName").admin?.readOnly).toBe(true);
    expect(
      fieldNamed(ProductPrices, "optionIds").admin?.components?.Field
    ).toContain("OptionIdsField");
    expect(
      fieldNamed(ProductPrices, "optionLabels").admin?.components?.Field
    ).toContain("OptionLabelsField");
    expect(fieldNamed(ProductPrices, "product").type).toBe("relationship");
    expect(fieldNamed(ProductPrices, "product").required).toBe(true);
    expect(fieldNamed(ProductPrices, "basePrice").admin?.readOnly).toBe(true);
    expect(fieldNamed(ProductPrices, "fetchedAt").admin?.readOnly).toBe(true);
    expect(fieldNamed(ProductPrices, "markupOverride").type).toBe("number");
    expect(fieldNamed(ProductPrices, "markupOverride").required).toBeFalsy();
    expect(
      fieldNamed(ProductPrices, "markupOverride").admin?.readOnly
    ).toBeFalsy();
    const override = fieldNamed(ProductPrices, "priceOverride");
    expect(override.required).toBeFalsy();
    expect(
      fieldNamed(ProductPrices, "markupOverride").admin?.components?.Field
    ).toContain("MarkupOverrideField");
    expect(override.admin?.components?.Field).toContain("PriceOverrideField");
  });

  it("uses the readable display label as title and searches label, key and product name", () => {
    expect(ProductPrices.admin?.useAsTitle).toBe("displayLabel");
    expect(ProductPrices.admin?.listSearchableFields).toEqual([
      "displayLabel",
      "key",
      "productName",
    ]);
    expect(
      Array.isArray(ProductPrices.endpoints)
        ? ProductPrices.endpoints.length
        : 0
    ).toBeGreaterThan(0);
  });

  it("derives manuallyEdited from priceOverride in beforeChange", async () => {
    const hook = ProductPrices.hooks?.beforeChange?.[0];
    expect(typeof hook).toBe("function");
    if (typeof hook !== "function") return;
    const run = (args: Record<string, unknown>) =>
      hook(args as never) as Promise<Record<string, unknown>>;

    expect(
      await run({ data: { priceOverride: 25 }, originalDoc: {} })
    ).toMatchObject({ manuallyEdited: true });
    expect(
      await run({ data: { priceOverride: null }, originalDoc: {} })
    ).toMatchObject({ manuallyEdited: false });
    // Refresh only sends basePrice/optionIds/fetchedAt — the existing
    // override still drives manuallyEdited.
    expect(
      await run({
        data: { basePrice: 12.5, optionIds: [1], fetchedAt: "x" },
        originalDoc: { priceOverride: 49.99 },
      })
    ).toMatchObject({ manuallyEdited: true });
    expect(
      await run({
        data: { basePrice: 12.5 },
        originalDoc: { priceOverride: null },
      })
    ).toMatchObject({ manuallyEdited: false });
    const clearedMarkup = await run({
      data: { markupOverride: null },
      originalDoc: { priceOverride: 30, markupOverride: 2 },
    });
    expect(clearedMarkup).toMatchObject({ manuallyEdited: true });
    expect(clearedMarkup).not.toHaveProperty("priceOverride");
    expect(
      await run({
        data: { priceOverride: null, markupOverride: 2.5 },
        originalDoc: { priceOverride: 30 },
      })
    ).toMatchObject({ priceOverride: null, manuallyEdited: false });
  });

  it("derives optionIds and labels from the edited key on save", async () => {
    const hook = ProductPrices.hooks?.beforeChange?.[0];
    if (typeof hook !== "function") return;
    const payload = {
      findByID: async () => ({
        id: 1,
        name: "Business Cards",
        optionGroups: [
          {
            group: "size",
            label: "Size",
            values: [{ optionId: 4, value: "3.5 x 2" }],
          },
          {
            group: "qty",
            label: "Quantity",
            values: [
              { optionId: 9, value: "250" },
              { optionId: 10, value: "500" },
            ],
          },
        ],
      }),
    };
    const result = (await hook({
      data: { key: "4-10" },
      originalDoc: {
        product: 1,
        key: "4-9",
        optionIds: [4, 9],
        optionLabels: [
          { group: "size", label: "Size", optionId: 4, value: "3.5 x 2" },
          { group: "qty", label: "Quantity", optionId: 9, value: "250" },
        ],
        displayLabel: "Size: 3.5 x 2, Quantity: 250",
        productName: "Business Cards",
      },
      req: { payload },
    } as never)) as Record<string, unknown>;

    expect(result.optionIds).toEqual([4, 10]);
    expect(result.displayLabel).toBe("Size: 3.5 x 2, Quantity: 500");
    expect(result.optionLabels).toEqual([
      { group: "size", label: "Size", optionId: 4, value: "3.5 x 2" },
      { group: "qty", label: "Quantity", optionId: 10, value: "500" },
    ]);
  });

  it("keeps markupOverride and priceOverride independent in beforeChange", async () => {
    const hook = ProductPrices.hooks?.beforeChange?.[0];
    if (typeof hook !== "function") return;
    const baseDoc: Record<string, unknown> = {
      product: 1,
      key: "4-9",
      optionIds: [4, 9],
      basePrice: 20,
      optionLabels: [
        { group: "size", label: "Size", optionId: 4, value: "3.5 x 2" },
      ],
      displayLabel: "Size: 3.5 x 2",
      productName: "Business Cards",
      markupOverride: null,
      priceOverride: null,
    };
    const run = (data: Record<string, unknown>, original = baseDoc) =>
      hook({ data, originalDoc: original, req: {} } as never) as Promise<
        Record<string, unknown>
      >;

    const markupOnly = await run({ markupOverride: 2.5 });
    expect(markupOnly).toMatchObject({
      markupOverride: 2.5,
      manuallyEdited: false,
    });
    expect(markupOnly).not.toHaveProperty("priceOverride");

    const priceOnly = await run({ priceOverride: 50 });
    expect(priceOnly).toMatchObject({
      priceOverride: 50,
      manuallyEdited: true,
    });
    expect(priceOnly).not.toHaveProperty("markupOverride");

    // A SinaLite basePrice change never recomputes or creates priceOverride.
    const manualBaseChange = await run(
      { basePrice: 25 },
      {
        ...baseDoc,
        markupOverride: 2.5,
        priceOverride: 50,
        manuallyEdited: true,
      }
    );
    expect(manualBaseChange).toMatchObject({
      basePrice: 25,
      manuallyEdited: true,
    });
    expect(manualBaseChange).not.toHaveProperty("priceOverride");

    const markupBaseChange = await run(
      { basePrice: 25 },
      { ...baseDoc, markupOverride: 2.5, priceOverride: null }
    );
    expect(markupBaseChange).toMatchObject({
      basePrice: 25,
      manuallyEdited: false,
    });
    expect(markupBaseChange).not.toHaveProperty("priceOverride");

    // Clearing Markup Override leaves an independent Price Override alone.
    const clearedMarkup = await run(
      { markupOverride: null },
      { ...baseDoc, markupOverride: 2.5, priceOverride: 30 }
    );
    expect(clearedMarkup).toMatchObject({
      markupOverride: null,
      manuallyEdited: true,
    });
    expect(clearedMarkup).not.toHaveProperty("priceOverride");

    // A manual retail price below wholesale stays valid without a markup.
    const belowWholesale = await run({ priceOverride: 15 });
    expect(belowWholesale).toMatchObject({
      priceOverride: 15,
      manuallyEdited: true,
    });
    expect(belowWholesale).not.toHaveProperty("markupOverride");
  });

  it("skips the product lookup when a create already supplies labels and product name", async () => {
    const hook = ProductPrices.hooks?.beforeChange?.[0];
    if (typeof hook !== "function") return;
    const findByID = vi.fn(async () => {
      throw new Error("product lookup should be skipped");
    });
    const result = (await hook({
      data: {
        product: 1,
        key: "4-9",
        optionIds: [4, 9],
        basePrice: 12,
        optionLabels: [
          { group: "size", label: "Size", optionId: 4, value: "3.5 x 2" },
          { group: "qty", label: "Quantity", optionId: 9, value: "250" },
        ],
        displayLabel: "Size: 3.5 x 2, Quantity: 250",
        productName: "Business Cards",
      },
      originalDoc: undefined,
      req: { payload: { findByID } },
    } as never)) as Record<string, unknown>;

    expect(findByID).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      productName: "Business Cards",
      displayLabel: "Size: 3.5 x 2, Quantity: 250",
    });
  });

  it("regenerates labels and product name from the product on save when missing", async () => {
    const hook = ProductPrices.hooks?.beforeChange?.[0];
    if (typeof hook !== "function") return;
    const payload = {
      findByID: async () => ({
        id: 1,
        name: "Business Cards",
        optionGroups: [
          {
            group: "size",
            label: "Size",
            values: [{ optionId: 4, value: "3.5 x 2" }],
          },
          {
            group: "qty",
            label: "Quantity",
            values: [{ optionId: 9, value: "250" }],
          },
        ],
      }),
    };
    const result = (await hook({
      data: { product: 1, key: "4-9", optionIds: [4, 9], basePrice: 12 },
      originalDoc: undefined,
      req: { payload },
    } as never)) as Record<string, unknown>;

    expect(result.productName).toBe("Business Cards");
    expect(result.displayLabel).toBe("Size: 3.5 x 2, Quantity: 250");
    expect(result.optionLabels).toEqual([
      { group: "size", label: "Size", optionId: 4, value: "3.5 x 2" },
      { group: "qty", label: "Quantity", optionId: 9, value: "250" },
    ]);
  });
});
