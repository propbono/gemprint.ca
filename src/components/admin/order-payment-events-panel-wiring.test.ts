// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { Orders } from "@/collections/Orders";
import { PaymentEvents } from "@/collections/PaymentEvents";

const PANEL_COMPONENT =
  "@/components/admin/order-payment-events-panel#OrderPaymentEventsPanel";

type AnyField = {
  name?: string;
  type: string;
  admin?: { components?: { Field?: string } };
  fields?: AnyField[];
};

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

describe("payment events panel wiring", () => {
  it("registers the panel on the Orders paymentAttempts field", () => {
    const field = findField(Orders.fields as AnyField[], "paymentAttempts");
    expect(field?.type).toBe("ui");
    expect(field?.admin?.components?.Field).toBe(PANEL_COMPONENT);
  });

  it("keeps a single payment-attempts panel field (no duplicate paymentEvents field)", () => {
    expect(
      findField(Orders.fields as AnyField[], "paymentEvents")
    ).toBeUndefined();
  });

  it("includes the panel component in the generated admin import map", () => {
    const importMap = readFileSync(
      resolve(process.cwd(), "src/app/(payload)/admin/importMap.js"),
      "utf8"
    );
    expect(importMap).toContain(PANEL_COMPONENT);
    expect(importMap).toContain(
      "@/components/admin/order-payment-events-panel"
    );
  });

  it("shows the audit columns in the Payment Events list view", () => {
    const defaultColumns = PaymentEvents.admin?.defaultColumns ?? [];
    expect(defaultColumns).toContain("outcome");
    expect(defaultColumns).toContain("reference");
  });
});
