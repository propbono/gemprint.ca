// @vitest-environment node
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { EmailLog } from "@/collections/EmailLog";
import { describe, expect, it } from "vitest";
import { isEmailType } from "./index";
import {
  EMAIL_TYPES,
  EMAIL_TYPE_LABELS,
  EMAIL_TYPE_SELECT_OPTIONS,
  ORDER_EMAIL_TYPE_DEFS,
} from "./types";

const EXPECTED_KEYS = [
  "order-confirmation",
  "payment-receipt",
  "invoice-ready",
  "shipped-tracking",
  "order-cancelled",
];

function emailLogTypeField(): {
  type: string;
  options?: { label: string; value: string }[];
} {
  const field = (EmailLog.fields ?? []).find(
    (candidate) => (candidate as { name?: string }).name === "type"
  );
  expect(field).toBeDefined();
  return field as {
    type: string;
    options?: { label: string; value: string }[];
  };
}

describe("email-type single source of truth", () => {
  it("keeps the exact five type keys and labels in the canonical tuple", () => {
    expect(ORDER_EMAIL_TYPE_DEFS.map((def) => def.type)).toEqual(EXPECTED_KEYS);
    expect(ORDER_EMAIL_TYPE_DEFS.map((def) => [def.type, def.label])).toEqual([
      ["order-confirmation", "Order confirmation"],
      ["payment-receipt", "Payment receipt"],
      ["invoice-ready", "Invoice ready"],
      ["shipped-tracking", "Shipped / tracking"],
      ["order-cancelled", "Order cancelled"],
    ]);
  });

  it("derives the runtime array, label lookup and select options from it", () => {
    expect(EMAIL_TYPES).toEqual(EXPECTED_KEYS);
    expect(Object.keys(EMAIL_TYPE_LABELS)).toEqual(EXPECTED_KEYS);
    expect(EMAIL_TYPE_SELECT_OPTIONS.map((option) => option.value)).toEqual(
      EXPECTED_KEYS
    );
    for (const def of ORDER_EMAIL_TYPE_DEFS) {
      expect(EMAIL_TYPE_LABELS[def.type]).toBe(def.label);
      expect(
        EMAIL_TYPE_SELECT_OPTIONS.find((option) => option.value === def.type)
      ).toEqual({ label: def.label, value: def.type });
    }
    for (const key of EXPECTED_KEYS) {
      expect(isEmailType(key)).toBe(true);
    }
    expect(isEmailType("not-an-email-type")).toBe(false);
    expect(isEmailType(42)).toBe(false);
  });

  it("keeps the email-log collection select options in lockstep", () => {
    const typeField = emailLogTypeField();
    expect(typeField.type).toBe("select");
    expect(typeField.options).toEqual(EMAIL_TYPE_SELECT_OPTIONS);
    expect(typeField.options?.map((option) => option.value)).toEqual(
      EXPECTED_KEYS
    );
    expect(typeField.options?.map((option) => option.label)).toEqual(
      ORDER_EMAIL_TYPE_DEFS.map((def) => def.label)
    );
  });

  it("has a customer order template module with a builder for every type", async () => {
    const templatesDir = fileURLToPath(new URL("./templates", import.meta.url));
    const templateFiles = readdirSync(templatesDir)
      .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))
      .map((name) => name.replace(/\.ts$/, ""))
      // Shared layout/helper modules and the non-order contact form.
      .filter(
        (name) =>
          name !== "layout" && name !== "shared" && name !== "contact-form"
      )
      .sort();
    expect(templateFiles).toEqual([...EXPECTED_KEYS].sort());

    for (const key of EXPECTED_KEYS) {
      const template = (await import(`./templates/${key}.ts`)) as Record<
        string,
        unknown
      >;
      const builders = Object.entries(template).filter(
        ([name, value]) =>
          typeof value === "function" && /^build.+(Email|Data)$/.test(name)
      );
      expect(builders.length).toBeGreaterThanOrEqual(2);
    }
  });
});
