import { describe, expect, it, vi } from "vitest";

vi.mock("@payloadcms/ui", () => ({
  useField: vi.fn(() => ({ value: undefined })),
}));
import {
  formatOptionIdsValue,
  formatOptionLabelEntries,
} from "./read-only-price-field";

describe("read-only price field formatting", () => {
  it("renders option ids as a readable comma-separated list", () => {
    expect(formatOptionIdsValue([4, 9, 30])).toBe("4, 9, 30");
    expect(formatOptionIdsValue("4-9-30")).toBe("4, 9, 30");
    expect(formatOptionIdsValue(null)).toBe("");
  });

  it("renders option label objects as readable label: value lines", () => {
    expect(
      formatOptionLabelEntries([
        { group: "size", label: "Size", optionId: 4, value: "3.5 x 2" },
        { group: "qty", label: "Quantity", optionId: 9, value: "250" },
      ])
    ).toEqual(["Size: 3.5 x 2", "Quantity: 250"]);
    expect(formatOptionLabelEntries(null)).toEqual([]);
  });
});
