import { describe, expect, it } from "vitest";
import { ProductPrices } from "@/collections/ProductPrices";
import { Pricing } from "@/globals/Pricing";
import { isAdminOrOperator } from "@/payload/access";

type FieldLike = {
  name?: string;
  type?: string;
  required?: boolean;
  defaultValue?: unknown;
  options?: { value?: string }[];
  admin?: { readOnly?: boolean; description?: string };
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
  it("offers a required 1 / 3 / 7 day cadence defaulting to 1", () => {
    const field = fieldNamed(Pricing, "priceRefreshDays");
    expect(field.type).toBe("select");
    expect(field.required).toBe(true);
    expect(field.defaultValue).toBe("1");
    expect(field.options?.map((option) => option.value)).toEqual([
      "1",
      "3",
      "7",
    ]);
  });

  it("keeps lastPriceRefreshAt, summary and cursor readonly in admin", () => {
    for (const name of [
      "lastPriceRefreshAt",
      "lastPriceRefreshSummary",
      "priceRefreshCursor",
    ]) {
      expect(fieldNamed(Pricing, name).admin?.readOnly).toBe(true);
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

  it("exposes the price-matrix fields with the override description and readonly basePrice/fetchedAt", () => {
    for (const name of [
      "product",
      "key",
      "optionIds",
      "basePrice",
      "priceOverride",
      "manuallyEdited",
      "fetchedAt",
    ]) {
      expect(fieldNamed(ProductPrices, name)).toBeTruthy();
    }
    expect(fieldNamed(ProductPrices, "product").type).toBe("relationship");
    expect(fieldNamed(ProductPrices, "product").required).toBe(true);
    expect(fieldNamed(ProductPrices, "basePrice").admin?.readOnly).toBe(true);
    expect(fieldNamed(ProductPrices, "fetchedAt").admin?.readOnly).toBe(true);
    const override = fieldNamed(ProductPrices, "priceOverride");
    expect(override.required).toBeFalsy();
    expect(override.admin?.description).toMatch(/final retail price/i);
    expect(override.admin?.description).toMatch(/refresh never overwrites/i);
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
  });
});
