import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { OptionGroupRowLabel } from "./option-group-row-label";

const useRowLabelMock = vi.hoisted(() => vi.fn());

vi.mock("@payloadcms/ui", () => ({
  useRowLabel: useRowLabelMock,
}));

describe("OptionGroupRowLabel", () => {
  beforeEach(() => {
    useRowLabelMock.mockReset();
  });

  it("renders the row's display label", () => {
    useRowLabelMock.mockReturnValue({
      data: { label: "Size", group: "size" },
      rowNumber: 0,
    });

    render(<OptionGroupRowLabel />);

    expect(screen.getByText("Size")).toBeInTheDocument();
  });

  it("falls back to the group key when the label is empty", () => {
    useRowLabelMock.mockReturnValue({
      data: { group: "coating" },
      rowNumber: 0,
    });

    render(<OptionGroupRowLabel />);

    expect(screen.getByText("coating")).toBeInTheDocument();
  });

  it("falls back to a numbered option group when both fields are empty", () => {
    useRowLabelMock.mockReturnValue({
      data: {},
      rowNumber: 2,
    });

    render(<OptionGroupRowLabel />);

    expect(screen.getByText("Option group 3")).toBeInTheDocument();
  });

  it("reads a row from an array-shaped payload using rowNumber", () => {
    useRowLabelMock.mockReturnValue({
      data: [
        { label: "Size", group: "size" },
        { label: "Coating", group: "coating" },
      ],
      rowNumber: 1,
    });

    render(<OptionGroupRowLabel />);

    expect(screen.getByText("Coating")).toBeInTheDocument();
  });
});
