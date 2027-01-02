import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ui = vi.hoisted(() => ({
  useField: vi.fn(),
}));

vi.mock("@payloadcms/ui", () => ({
  useField: ui.useField,
}));

import { markupFromPrice } from "@/lib/prices/markup";
import {
  MarkupOverrideField,
  PriceOverrideField,
  priceFromMarkup,
} from "./price-override-fields";

function mockFields(values: Record<string, unknown>) {
  const setters = {
    basePrice: vi.fn(),
    markupOverride: vi.fn(),
    priceOverride: vi.fn(),
  };
  ui.useField.mockImplementation(({ path }: { path: string }) => ({
    value: values[path],
    setValue: setters[path as keyof typeof setters],
  }));
  return setters;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("price/markup override helpers", () => {
  it("calculates retail price from base price and markup", () => {
    expect(priceFromMarkup(20, 2.5)).toBe(50);
    expect(priceFromMarkup(20.75, 2.5)).toBe(52);
    expect(priceFromMarkup(0, 2.5)).toBeNull();
  });

  it("calculates markup from base price and retail price", () => {
    expect(markupFromPrice(20, 50)).toBe(2.5);
    expect(markupFromPrice(20, 52)).toBe(2.6);
    expect(markupFromPrice(20, 25)).toBe(1.25);
    expect(markupFromPrice(0, 25)).toBeNull();
  });
});

describe("independent override admin fields", () => {
  it("previews basePrice × markupOverride without writing priceOverride", () => {
    const setters = mockFields({ basePrice: 20, markupOverride: 2.5 });
    render(<MarkupOverrideField />);

    expect(screen.getByText(/\$50\.00/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Markup Override"), {
      target: { value: "3" },
    });
    expect(setters.markupOverride).toHaveBeenCalledWith(3);
    expect(setters.priceOverride).not.toHaveBeenCalled();
  });

  it("clears markupOverride without clearing a manual priceOverride", () => {
    const setters = mockFields({
      basePrice: 20,
      markupOverride: 2.5,
      priceOverride: 30,
    });
    render(<MarkupOverrideField />);

    fireEvent.change(screen.getByLabelText("Markup Override"), {
      target: { value: "" },
    });
    expect(setters.markupOverride).toHaveBeenCalledWith(null);
    expect(setters.priceOverride).not.toHaveBeenCalled();
  });

  it("previews the equivalent markup without writing markupOverride", () => {
    const setters = mockFields({ basePrice: 20, priceOverride: 50 });
    render(<PriceOverrideField />);

    expect(screen.getByText(/2\.5×/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Price Override"), {
      target: { value: "45" },
    });
    expect(setters.priceOverride).toHaveBeenCalledWith(45);
    expect(setters.markupOverride).not.toHaveBeenCalled();
  });

  it("clears priceOverride without clearing markupOverride", () => {
    const setters = mockFields({
      basePrice: 20,
      markupOverride: 2.5,
      priceOverride: 30,
    });
    render(<PriceOverrideField />);

    fireEvent.change(screen.getByLabelText("Price Override"), {
      target: { value: "" },
    });
    expect(setters.priceOverride).toHaveBeenCalledWith(null);
    expect(setters.markupOverride).not.toHaveBeenCalled();
  });
});
