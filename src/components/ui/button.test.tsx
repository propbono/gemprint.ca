import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Button } from "./button";

describe("Button pending state", () => {
  it("disables and shows a spinner + pending label while pending", () => {
    render(
      <Button pending pendingLabel="Adding…">
        Add to cart
      </Button>
    );

    const button = screen.getByRole("button");
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(button).toHaveTextContent("Adding…");
    expect(button).not.toHaveTextContent("Add to cart");
    // The spinner is present but hidden from the accessible name.
    expect(button.querySelector("svg")).toBeInTheDocument();
    expect(button.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });

  it("keeps the original label and enabled state when not pending", () => {
    render(<Button>Add to cart</Button>);

    const button = screen.getByRole("button");
    expect(button).toBeEnabled();
    expect(button).toHaveTextContent("Add to cart");
    expect(button).not.toHaveAttribute("aria-busy");
  });
});
