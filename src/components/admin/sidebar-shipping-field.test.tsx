import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ui = vi.hoisted(() => ({
  useField: vi.fn(),
}));

vi.mock("@payloadcms/ui", () => ({
  useField: ui.useField,
}));

import {
  SIDEBAR_SHIPPING_PATH,
  SidebarShippingField,
  parseShippingInput,
} from "./sidebar-shipping-field";

function mockField(overrides: Record<string, unknown> = {}) {
  const setValue = vi.fn();
  ui.useField.mockReturnValue({
    value: 12.5,
    setValue,
    showError: false,
    errorMessage: undefined,
    ...overrides,
  });
  return { setValue };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("SidebarShippingField", () => {
  it("binds to the nested totals.shipping form path", () => {
    mockField();
    render(<SidebarShippingField />);
    expect(ui.useField).toHaveBeenCalledWith({
      path: SIDEBAR_SHIPPING_PATH,
    });
    expect(SIDEBAR_SHIPPING_PATH).toBe("totals.shipping");
  });

  it("renders a labelled number input showing the current shipping value", () => {
    mockField({ value: 42.75 });
    render(<SidebarShippingField />);
    const input = screen.getByLabelText(
      "Shipping price (CAD)"
    ) as HTMLInputElement;
    expect(input.type).toBe("number");
    expect(input.name).toBe("totals.shipping");
    expect(input.value).toBe("42.75");
  });

  it("writes parsed numeric values to form state on change", () => {
    const { setValue } = mockField();
    render(<SidebarShippingField />);
    const input = screen.getByLabelText("Shipping price (CAD)");
    fireEvent.change(input, { target: { value: "65.25" } });
    expect(setValue).toHaveBeenCalledWith(65.25);
  });

  it("writes null when the input is cleared or not a number", () => {
    const { setValue } = mockField();
    render(<SidebarShippingField />);
    const input = screen.getByLabelText("Shipping price (CAD)");
    fireEvent.change(input, { target: { value: "" } });
    expect(setValue).toHaveBeenLastCalledWith(null);
    expect(parseShippingInput("")).toBeNull();
    expect(parseShippingInput("abc")).toBeNull();
    expect(parseShippingInput("0")).toBe(0);
  });

  it("shows the field error when validation fails", () => {
    mockField({
      showError: true,
      errorMessage: "Shipping cannot be negative.",
    });
    render(<SidebarShippingField />);
    expect(screen.getByText("Shipping cannot be negative.")).toBeTruthy();
  });
});
