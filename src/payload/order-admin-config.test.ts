import { describe, expect, it } from "vitest";
// Import the config first to break the collection -> hook -> service -> config
// cycle the same way the app does (see order-list-config.test.ts).
import "../../payload.config";
import type { Condition, Field } from "payload";
import { Orders } from "../collections/Orders";
import { applyOrderCreateDefaults } from "./order-defaults";

type AnyField = Field & {
  name?: string;
  label?: unknown;
  fields?: AnyField[];
  admin?: {
    condition?: Condition;
    readOnly?: boolean;
    position?: string;
    components?: { Field?: unknown };
  };
  required?: boolean;
  defaultValue?: unknown;
  access?: {
    read?: unknown;
    create?: unknown;
    update?: unknown;
  };
};

const fields = Orders.fields as AnyField[];

function walk(input: AnyField[], found: AnyField[] = []): AnyField[] {
  for (const field of input) {
    found.push(field);
    if (field.fields) walk(field.fields, found);
  }
  return found;
}

const allFields = walk(fields);

function fieldByName(name: string): AnyField {
  const match = allFields.find((field) => field.name === name);
  if (!match) throw new Error(`missing field ${name}`);
  return match;
}

function collapsibleByLabel(label: string): AnyField {
  const match = fields.find(
    (field) => field.type === "collapsible" && field.label === label
  );
  if (!match) throw new Error(`missing collapsible ${label}`);
  return match;
}

function descendantNames(field: AnyField): string[] {
  return walk(field.fields ?? [])
    .map((child) => child.name)
    .filter((name): name is string => Boolean(name));
}

/** Mirrors Payload's DocumentFields split: only top-level `position: "sidebar"`
 * fields move to the right-hand sidebar; everything else stays in the main column. */
const sidebarFields = fields.filter(
  (field) => field.admin?.position === "sidebar"
);
const mainColumnFields = fields.filter(
  (field) => field.admin?.position !== "sidebar"
);

function runCondition(
  field: AnyField,
  operation: "create" | "update"
): boolean {
  const condition = field.admin?.condition;
  if (!condition) throw new Error("missing condition");
  return Boolean(condition({}, {}, { operation } as never));
}

describe("orders admin create vs edit visibility", () => {
  const laterStageSections = ["Status & system", "Payment", "Invoice (Wave)"];

  it("hides later-stage sections on create and shows them on update", () => {
    for (const label of laterStageSections) {
      const section = collapsibleByLabel(label);
      expect(runCondition(section, "create")).toBe(false);
      expect(runCondition(section, "update")).toBe(true);
    }
  });

  it("keeps intake fields visible on create", () => {
    for (const label of ["Customer & delivery", "Items & artwork"]) {
      const section = collapsibleByLabel(label);
      expect(section.admin?.condition).toBeUndefined();
    }
    expect(fieldByName("orderNumber").admin?.condition).toBeUndefined();
    expect(fieldByName("channel").admin?.condition).toBeUndefined();
  });

  it("keeps the Discount & shipping sidebar section visible on create so the operator can set a discount", () => {
    const section = collapsibleByLabel("Discount & shipping");
    expect(section.admin?.position).toBe("sidebar");
    expect(section.admin?.condition).toBeUndefined();
    expect(fieldByName("discountType").defaultValue).toBe("none");
  });

  it("places the discount inputs in the sidebar and the editable shipping input in the sidebar, not the main column", () => {
    const discountInputs = ["discountType", "discountValue", "discountReason"];
    const sidebarNames = sidebarFields.flatMap(descendantNames);
    for (const name of discountInputs) {
      expect(sidebarNames).toContain(name);
    }
    const mainColumnNames = mainColumnFields.flatMap(descendantNames);
    for (const name of discountInputs) {
      expect(mainColumnNames).not.toContain(name);
    }

    // The editable shipping input is a sidebar `ui` field bound to
    // `totals.shipping` via the custom component; the main-column
    // `totals.shipping` field is the read-only display.
    const sidebarShipping = sidebarFields
      .flatMap((field) => walk([field]))
      .find((field) => field.name === "sidebarShippingPrice");
    expect(sidebarShipping?.type).toBe("ui");
    expect(sidebarShipping?.admin?.components?.Field).toBe(
      "@/components/admin/sidebar-shipping-field#SidebarShippingField"
    );
    expect(fieldByName("shipping").admin?.readOnly).toBe(true);
  });

  it("gives every required field in a hidden section a default", () => {
    for (const label of laterStageSections) {
      const section = collapsibleByLabel(label);
      for (const child of walk(section.fields ?? [])) {
        if (child.required === true) {
          expect(child.defaultValue).not.toBeUndefined();
        }
      }
    }
  });

  it("renders the items array with the catalogue cascade component", () => {
    const items = fieldByName("items");
    expect(items.type).toBe("array");
    expect(items.admin?.components?.Field).toBe(
      "@/components/admin/order-items#OrderItemsField"
    );
  });

  it("renders the payment-attempts sidebar panel and hides it on create", () => {
    const panel = fieldByName("paymentAttempts");
    expect(panel.type).toBe("ui");
    expect(panel.admin?.components?.Field).toBe(
      "@/components/admin/order-payment-events-panel#OrderPaymentEventsPanel"
    );
    expect(panel.admin?.condition).toBeDefined();
    expect(runCondition(panel, "create")).toBe(false);
    expect(runCondition(panel, "update")).toBe(true);
  });
});

describe("orders admin read-only system fields", () => {
  const readOnlyFields = [
    "invoiceStatus",
    "statusBeforeHold",
    "createdBy",
    "paymentReference",
    "paymentGross",
    "paymentFee",
    "paidAt",
    "operatorPaymentConfirmed",
    "waveInvoiceId",
    "waveInvoiceNumber",
    "waveInvoiceUrl",
    "wavePdfUrl",
    "waveInvoicedAt",
    "wavePaymentId",
    "wavePaymentRecordedAt",
    "waveStatusSyncedAt",
    "sinaLiteOrderId",
    "sinaLiteStatus",
  ];

  it("marks system-populated fields read-only", () => {
    for (const name of readOnlyFields) {
      expect(fieldByName(name).admin?.readOnly).toBe(true);
    }
  });

  it("marks the main-column totals view read-only, including the computed shipping display", () => {
    for (const name of ["subtotal", "discount", "tax", "shipping", "total"]) {
      expect(fieldByName(name).admin?.readOnly).toBe(true);
    }
  });

  it("keeps payment rail/status and intake fields editable", () => {
    for (const name of [
      "orderNumber",
      "channel",
      "paymentProvider",
      "paymentStatus",
      "jobStatus",
      "notes",
    ]) {
      expect(fieldByName(name).admin?.readOnly).not.toBe(true);
    }
  });
});

describe("order discount fields", () => {
  const discountFields = ["discountType", "discountValue", "discountReason"];

  const asReq = (user: unknown) => ({ req: { user } }) as never;
  const operator = { collection: "users", id: 1, role: "admin" };
  const customer = { collection: "customers", id: 2, client: 5 };

  it("keeps the editable discount fields operator-editable and the computed amount read-only", () => {
    for (const name of discountFields) {
      expect(fieldByName(name).admin?.readOnly).not.toBe(true);
    }
    expect(fieldByName("discount").admin?.readOnly).toBe(true);
  });

  it("restricts reading and writing the discount fields to operators/admin", () => {
    for (const name of discountFields) {
      const access = fieldByName(name).access;
      for (const key of ["read", "create", "update"] as const) {
        const fn = access?.[key] as ((args: never) => boolean) | undefined;
        expect(fn).toBeTypeOf("function");
        expect(fn?.(asReq(operator))).toBe(true);
        expect(fn?.(asReq(customer))).toBe(false);
        expect(fn?.(asReq(null))).toBe(false);
      }
    }
  });

  it("validates discountValue and defaults discountType to none", () => {
    const value = fieldByName("discountValue") as AnyField & {
      validate?: (v: unknown, o?: unknown) => unknown;
    };
    expect(value.validate).toBeTypeOf("function");
    expect(
      value.validate?.(-1, { siblingData: { discountType: "amount" } })
    ).toMatch(/cannot be negative/);
    expect(
      value.validate?.(101, { siblingData: { discountType: "percent" } })
    ).toMatch(/cannot exceed 100/);
    expect(fieldByName("discountType").defaultValue).toBe("none");
  });
});

describe("applyOrderCreateDefaults", () => {
  it("fills required hidden-section fields so an intake-only create succeeds", () => {
    const data: Record<string, unknown> = { client: 3, items: [] };
    const result = applyOrderCreateDefaults({
      data,
      operation: "create",
      req: { user: { collection: "users", id: 9 } },
    } as never) as Record<string, unknown>;

    expect(result).toMatchObject({
      channel: "manual",
      jobStatus: "quote",
      invoiceStatus: "none",
      paymentStatus: "unpaid",
      createdBy: 9,
    });
  });

  it("preserves explicit values and does nothing on update", () => {
    const siteOrder: Record<string, unknown> = {
      channel: "site",
      jobStatus: "paid",
      invoiceStatus: "SENT",
      paymentStatus: "paid",
    };
    expect(
      applyOrderCreateDefaults({
        data: siteOrder,
        operation: "create",
        req: { user: null },
      } as never)
    ).toMatchObject(siteOrder);

    const updateData = { client: 3 };
    expect(
      applyOrderCreateDefaults({
        data: updateData,
        operation: "update",
        req: { user: { collection: "users", id: 9 } },
      } as never)
    ).toBe(updateData);
  });
});
