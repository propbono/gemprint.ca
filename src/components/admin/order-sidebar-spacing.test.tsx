import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Orders } from "@/collections/Orders";
import { OrderSidebarPanel } from "./sidebar-section";
import {
  ORDER_SIDEBAR_COLLAPSIBLE_STYLE,
  ORDER_SIDEBAR_PANEL_STYLE,
  ORDER_SIDEBAR_SECTION_GAP,
} from "./sidebar-section-style";

type AnyField = {
  label?: string;
  type: string;
  admin?: {
    position?: string;
    style?: Record<string, unknown>;
  };
};

const PANEL_COMPONENTS = [
  "order-status-panel.tsx",
  "wave-invoice-panel.tsx",
  "order-emails-panel.tsx",
  "order-payment-events-panel.tsx",
];

describe("admin order sidebar section spacing", () => {
  it("defines a positive shared vertical gap", () => {
    expect(ORDER_SIDEBAR_SECTION_GAP).toMatch(/^\d+px$/);
    expect(Number.parseInt(ORDER_SIDEBAR_SECTION_GAP, 10)).toBeGreaterThan(0);
    expect(ORDER_SIDEBAR_PANEL_STYLE.marginBottom).toBe(
      ORDER_SIDEBAR_SECTION_GAP
    );
  });

  it("applies the shared gap to the custom sidebar panels", () => {
    for (const file of PANEL_COMPONENTS) {
      const source = readFileSync(
        resolve(process.cwd(), "src/components/admin", file),
        "utf8"
      );
      expect(source, file).toContain(
        'import { OrderSidebarPanel } from "./sidebar-section";'
      );
      expect(source, file).toContain("<OrderSidebarPanel>");
    }
  });

  it("renders the shared sidebar panel wrapper with the bottom margin", () => {
    render(
      <OrderSidebarPanel>
        <span>Panel body</span>
      </OrderSidebarPanel>
    );
    const body = screen.getByText("Panel body");
    const root = body.parentElement;
    expect(root).not.toBeNull();
    expect(root?.style.marginBottom).toBe(ORDER_SIDEBAR_SECTION_GAP);
  });

  it("gives the sidebar Discount & shipping collapsible the same gap without a doubled top margin", () => {
    const fields = Orders.fields as AnyField[];
    const pricing = fields.find(
      (field) =>
        field.type === "collapsible" && field.label === "Discount & shipping"
    );
    expect(pricing?.admin?.position).toBe("sidebar");
    expect(pricing?.admin?.style).toMatchObject(
      ORDER_SIDEBAR_COLLAPSIBLE_STYLE
    );
    expect(ORDER_SIDEBAR_COLLAPSIBLE_STYLE.marginTop).toBe(0);
    expect(ORDER_SIDEBAR_COLLAPSIBLE_STYLE.marginBottom).toBe(
      ORDER_SIDEBAR_SECTION_GAP
    );
  });
});
