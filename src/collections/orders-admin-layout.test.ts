// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ORDER_SIDEBAR_SECTION_GAP } from "@/components/admin/sidebar-section-style";
import { Orders } from "./Orders";

type AnyField = {
  name?: string;
  type: string;
  label?: string;
  admin?: {
    position?: string;
    condition?: unknown;
    style?: Record<string, unknown>;
    readOnly?: boolean;
    components?: { Field?: string };
  };
  fields?: AnyField[];
};

const fields = Orders.fields as AnyField[];

function findField(list: AnyField[], name: string): AnyField | undefined {
  for (const field of list) {
    if (field.name === name) return field;
    if (field.fields) {
      const nested = findField(field.fields, name);
      if (nested) return nested;
    }
  }
  return undefined;
}

function collapsibleContaining(
  list: AnyField[],
  name: string
): AnyField | undefined {
  return list.find(
    (field) =>
      field.type === "collapsible" &&
      (field.fields ?? []).some((child) => child.name === name)
  );
}

function collapsibleByLabel(label: string): AnyField | undefined {
  return fields.find(
    (field) => field.type === "collapsible" && field.label === label
  );
}

const sidebarFields = fields.filter(
  (field) => field.admin?.position === "sidebar"
);
const mainColumnFields = fields.filter(
  (field) => field.admin?.position !== "sidebar"
);

describe("Orders admin layout", () => {
  it("renders the Job status panel in the sidebar on update", () => {
    const field = fields.find((f) => f.name === "jobStatusActions");
    expect(field?.type).toBe("ui");
    expect(field?.admin?.position).toBe("sidebar");
    expect(field?.admin?.condition).toBeTypeOf("function");
    expect(field?.admin?.components?.Field).toBe(
      "@/components/admin/order-status-panel#OrderStatusPanel"
    );
  });

  it("renders the Wave invoicing panel in the sidebar on update", () => {
    const field = fields.find((f) => f.name === "waveInvoicingActions");
    expect(field?.type).toBe("ui");
    expect(field?.admin?.position).toBe("sidebar");
    expect(field?.admin?.condition).toBeTypeOf("function");
    expect(field?.admin?.components?.Field).toBe(
      "@/components/admin/wave-invoice-panel#WaveInvoicePanel"
    );
  });

  it("renders the Emails panel in the sidebar on update", () => {
    const field = fields.find((f) => f.name === "emailActions");
    expect(field?.type).toBe("ui");
    expect(field?.label).toBe("Emails");
    expect(field?.admin?.position).toBe("sidebar");
    expect(field?.admin?.condition).toBeTypeOf("function");
    expect(field?.admin?.components?.Field).toBe(
      "@/components/admin/order-emails-panel#OrderEmailsPanel"
    );
    expect(collapsibleContaining(fields, "emailActions")).toBeUndefined();
  });

  it("keeps the Wave action panel out of the main-column collapsible", () => {
    expect(
      collapsibleContaining(fields, "waveInvoicingActions")
    ).toBeUndefined();
  });

  it("puts the Totals group in the main-column normal flow with read-only values", () => {
    const totalsSection = collapsibleByLabel("Totals");
    expect(totalsSection).toBeDefined();
    expect(totalsSection?.admin?.position).toBeUndefined();
    expect(totalsSection?.admin?.condition).toBeUndefined();

    const totalsGroup = totalsSection?.fields?.find(
      (f) => f.name === "totals" && f.type === "group"
    );
    expect(totalsGroup).toBeDefined();
    for (const name of ["subtotal", "discount", "tax", "shipping", "total"]) {
      const field = totalsGroup?.fields?.find((f) => f.name === name);
      expect(field, `missing totals.${name}`).toBeDefined();
      expect(field?.admin?.readOnly).toBe(true);
    }

    // The computed Totals block must not be moved into the sidebar.
    expect(findField(sidebarFields, "totals")).toBeUndefined();
  });

  it("puts the discount inputs in a sidebar Discount & shipping collapsible", () => {
    const pricing = collapsibleByLabel("Discount & shipping");
    expect(pricing?.admin?.position).toBe("sidebar");
    expect(pricing?.admin?.condition).toBeUndefined();
    expect(pricing?.admin?.style).toMatchObject({
      marginBottom: ORDER_SIDEBAR_SECTION_GAP,
      marginTop: 0,
    });

    for (const name of ["discountType", "discountValue", "discountReason"]) {
      expect(findField(pricing?.fields ?? [], name)).toBeDefined();
      expect(findField(mainColumnFields, name)).toBeUndefined();
    }
    expect(findField(mainColumnFields, "discountType")).toBeUndefined();
    expect(
      findField(collapsibleByLabel("Totals")?.fields ?? [], "discountType")
    ).toBeUndefined();
  });

  it("renders the single editable shipping input in the sidebar, bound to totals.shipping", () => {
    const pricing = collapsibleByLabel("Discount & shipping");
    const shippingInput = findField(
      pricing?.fields ?? [],
      "sidebarShippingPrice"
    );
    expect(shippingInput?.type).toBe("ui");
    expect(shippingInput?.admin?.components?.Field).toBe(
      "@/components/admin/sidebar-shipping-field#SidebarShippingField"
    );
    expect(findField(sidebarFields, "sidebarShippingPrice")).toBe(
      shippingInput
    );

    // The main-column `totals.shipping` field is only the read-only display;
    // no other editable shipping field exists in the main column.
    const totalsSection = collapsibleByLabel("Totals");
    const mainShipping = findField(totalsSection?.fields ?? [], "shipping");
    expect(mainShipping?.admin?.readOnly).toBe(true);
  });

  it("registers the sidebar shipping input component in the admin import map", () => {
    const importMap = readFileSync(
      resolve(process.cwd(), "src/app/(payload)/admin/importMap.js"),
      "utf8"
    );
    expect(importMap).toContain(
      "@/components/admin/sidebar-shipping-field#SidebarShippingField"
    );
  });

  it("keeps the Totals group visible on create so the section stays in flow", () => {
    const totalsSection = collapsibleByLabel("Totals");
    expect(totalsSection?.admin?.condition).toBeUndefined();
  });

  it("keeps the Wave invoice fields in the main-column collapsible", () => {
    const collapsible = collapsibleContaining(fields, "invoiceStatus");
    expect(collapsible).toBeDefined();
    expect(collapsible?.fields?.some((f) => f.name === "waveInvoiceId")).toBe(
      true
    );
    expect(
      collapsible?.fields?.some((f) => f.name === "waveInvoiceNumber")
    ).toBe(true);
    expect(findField(fields, "wavePdfUrl")).toBeDefined();
  });

  it("groups tracking fields in a Shipping & tracking collapsible hidden on create", () => {
    const collapsible = collapsibleContaining(fields, "trackingCarrier");
    expect(collapsible?.label).toBe("Shipping & tracking");
    expect(collapsible?.admin?.condition).toBeTypeOf("function");
    expect(collapsible?.fields?.some((f) => f.name === "trackingNumber")).toBe(
      true
    );
    expect(collapsible?.fields?.some((f) => f.name === "trackingUrl")).toBe(
      true
    );

    const trackingUrl = findField(fields, "trackingUrl") as AnyField & {
      validate?: unknown;
    };
    expect(trackingUrl?.validate).toBeTypeOf("function");
  });
});
