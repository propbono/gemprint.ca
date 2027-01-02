import { describe, expect, it, vi } from "vitest";

vi.mock("@payloadcms/ui", () => ({
  useField: vi.fn(() => ({ value: undefined, setValue: vi.fn() })),
}));

import { markupFromPrice, priceFromMarkup } from "./price-override-fields";

describe("price/markup override link", () => {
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
