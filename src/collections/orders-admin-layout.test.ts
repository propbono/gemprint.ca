// @vitest-environment node
import { describe, expect, it } from "vitest";
import { Orders } from "./Orders";

type AnyField = {
  name?: string;
  type: string;
  label?: string;
  admin?: {
    position?: string;
    condition?: unknown;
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

  it("puts the discount inputs and shipping in a sidebar Pricing collapsible", () => {
    const pricing = fields.find(
      (f) => f.type === "collapsible" && f.label === "Pricing"
    );
    expect(pricing?.admin?.position).toBe("sidebar");
    expect(pricing?.admin?.condition).toBeUndefined();

    const pricingInputs = [
      "discountType",
      "discountValue",
      "discountReason",
      "shipping",
    ];
    const mainColumnFields = fields.filter(
      (f) => f.admin?.position !== "sidebar"
    );
    for (const name of pricingInputs) {
      expect(findField(pricing?.fields ?? [], name)).toBeDefined();
      expect(findField(mainColumnFields, name)).toBeUndefined();
    }
    // The computed totals stay alongside the editable pricing inputs.
    for (const name of ["subtotal", "discount", "tax", "total"]) {
      expect(findField(pricing?.fields ?? [], name)).toBeDefined();
    }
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
