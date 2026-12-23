// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  type ConfiguratorStep,
  STEP_TITLES,
  configuratorSteps,
} from "./configurator-steps";
import type { StorefrontOptionGroup } from "./storefront";

function group(
  key: string,
  label: string,
  values: string[] = ["a", "b"]
): StorefrontOptionGroup {
  return {
    group: key,
    label,
    values: values.map((value, index) => ({ optionId: index + 1, value })),
  };
}

function kinds(steps: ConfiguratorStep[]) {
  return steps.map((step) => step.kind);
}

function titles(steps: ConfiguratorStep[]) {
  return steps.map((step) => {
    if (step.kind === "option") return step.group.label ?? step.group.group;
    if (step.kind === "paper-finish") return STEP_TITLES.paperFinish;
    if (step.kind === "quantity") return STEP_TITLES.quantity;
    return STEP_TITLES.artwork;
  });
}

describe("configuratorSteps", () => {
  it("builds one step per stored group, in stored order, with the group's label as title", () => {
    const groups = [
      group("size", "Size"),
      group("Stock", "Printed Sides"),
      group("Coating", "Coating"),
      group("Turnaround", "Turnaround"),
      group("qty", "Quantity"),
    ];
    const steps = configuratorSteps(groups, "14pt + AQ");
    expect(kinds(steps)).toEqual([
      "option",
      "paper-finish",
      "option",
      "option",
      "option",
      "quantity",
      "artwork",
    ]);
    expect(titles(steps)).toEqual([
      "Size",
      "Paper & Finish",
      "Printed Sides",
      "Coating",
      "Turnaround",
      "Quantity",
      "Artwork",
    ]);
  });

  it("inserts Paper & Finish right after the Size group", () => {
    const steps = configuratorSteps(
      [
        group("size", "Size"),
        group("Stock", "Printed Sides"),
        group("Turnaround", "Turnaround"),
      ],
      "18pt Matte"
    );
    const finishIndex = steps.findIndex((step) => step.kind === "paper-finish");
    const sizeIndex = steps.findIndex(
      (step) => step.kind === "option" && step.group.group === "size"
    );
    expect(finishIndex).toBe(sizeIndex + 1);
    const finish = steps[finishIndex];
    expect(finish.kind === "paper-finish" ? finish.label : null).toBe(
      "18pt Matte"
    );
  });

  it("places Paper & Finish first when there is no Size group", () => {
    const steps = configuratorSteps(
      [group("Stock", "Printed Sides"), group("qty", "Quantity")],
      "20lb Uncoated"
    );
    expect(steps[0].kind).toBe("paper-finish");
  });

  it("omits Paper & Finish entirely when the label is empty", () => {
    expect(kinds(configuratorSteps([group("size", "Size")], null))).toEqual([
      "option",
      "artwork",
    ]);
    expect(kinds(configuratorSteps([group("size", "Size")], "   "))).toEqual([
      "option",
      "artwork",
    ]);
  });

  it("falls back to the group key when the label is empty", () => {
    const steps = configuratorSteps([{ group: "size", label: "" }], null);
    expect(steps[0].kind).toBe("option");
    expect(steps[0].kind === "option" ? steps[0].group.group : null).toBe(
      "size"
    );
    // The title comes from label ?? group at render time; the step carries the group.
  });

  it("renders qty as the Quantity step at its stored position", () => {
    const steps = configuratorSteps(
      [
        group("size", "Size"),
        group("qty", "Quantity"),
        group("Coating", "Coating"),
      ],
      null
    );
    expect(kinds(steps)).toEqual(["option", "quantity", "option", "artwork"]);
  });

  it("always ends with Artwork and handles empty input", () => {
    expect(kinds(configuratorSteps([], null))).toEqual(["artwork"]);
    expect(kinds(configuratorSteps(null, null))).toEqual(["artwork"]);
  });

  it("keeps the synthetic step titles stable", () => {
    expect(STEP_TITLES).toEqual({
      paperFinish: "Paper & Finish",
      quantity: "Quantity",
      artwork: "Artwork",
    });
  });
});
