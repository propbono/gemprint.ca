// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  STEP_TITLES,
  configuratorSteps,
  type ConfiguratorStep,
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

/** The launch business-card SKU's real group set, in Payload order. */
const businessCardGroups: StorefrontOptionGroup[] = [
  group("size", "Size", ["3.5 x 2", "3.5 x 1.75"]),
  group("qty", "Quantity", ["50", "250"]),
  group("Stock", "Sides", ["14PT Printed 1 Side (4/0)"]),
  group("Turnaround", "Turnaround", ["2 - 4 Business Days", "Next Day"]),
  group("Coating", "Coating", ["Matte Lamination 2 Sided"]),
  group("Round Corners", "Round Corners", ["NO", "YES"]),
];

function kinds(steps: ConfiguratorStep[]) {
  return steps.map((step) => step.kind);
}

describe("configuratorSteps", () => {
  it("renders the captain-corrected kit v2 attribute order: size, finish, sides, turnaround, quantity, artwork", () => {
    const steps = configuratorSteps(businessCardGroups, "18pt Matte");
    expect(kinds(steps)).toEqual([
      "size",
      "finish",
      "sides",
      "turnaround",
      "quantity",
      "artwork",
    ]);
  });

  it("labels the sides step Printed sides", () => {
    expect(STEP_TITLES.sides).toBe("Printed sides");
    expect(STEP_TITLES).toEqual({
      size: "Size",
      finish: "Paper & finish",
      sides: "Printed sides",
      quantity: "Quantity",
      turnaround: "Turnaround",
      artwork: "Artwork",
    });
  });

  it("folds SKU-specific finishing groups into Paper & finish in a stable order", () => {
    const steps = configuratorSteps(businessCardGroups, "18pt Matte");
    const finish = steps.find((step) => step.kind === "finish");
    expect(finish && finish.kind === "finish" ? finish.finishLabel : null).toBe(
      "18pt Matte"
    );
    expect(
      finish && finish.kind === "finish"
        ? finish.groups.map((entry) => entry.group)
        : []
    ).toEqual(["Coating", "Round Corners"]);
  });

  it("keeps the finishing groups sorted by the canonical order regardless of payload order", () => {
    const shuffled = [
      group("size", "Size"),
      group("Hemming", "Hemming"),
      group("Stock", "Sides"),
      group("Grommets", "Grommets"),
      group("Coating", "Coating"),
      group("qty", "Quantity"),
      group("Turnaround", "Turnaround"),
    ];
    const finish = configuratorSteps(shuffled, null).find(
      (step) => step.kind === "finish"
    );
    expect(
      finish && finish.kind === "finish"
        ? finish.groups.map((entry) => entry.group)
        : []
    ).toEqual(["Coating", "Grommets", "Hemming"]);
  });

  it("never emits qty as a visible group", () => {
    const steps = configuratorSteps(businessCardGroups, null);
    const finish = steps.find((step) => step.kind === "finish");
    const extras =
      finish && finish.kind === "finish"
        ? finish.groups.map((entry) => entry.group)
        : [];
    expect(extras).not.toContain("qty");
  });

  it("omits Paper & finish only when the product has neither a finish label nor finishing groups", () => {
    const bare = [
      group("size", "Size"),
      group("Stock", "Sides"),
      group("Turnaround", "Turnaround"),
    ];
    expect(kinds(configuratorSteps(bare, null))).toEqual([
      "size",
      "sides",
      "turnaround",
      "quantity",
      "artwork",
    ]);
    expect(kinds(configuratorSteps(bare, "14pt + AQ"))).toEqual([
      "size",
      "finish",
      "sides",
      "turnaround",
      "quantity",
      "artwork",
    ]);
  });

  it("omits a canonical step whose group is missing and handles empty input", () => {
    expect(kinds(configuratorSteps([], null))).toEqual(["quantity", "artwork"]);
    expect(kinds(configuratorSteps(null, null))).toEqual([
      "quantity",
      "artwork",
    ]);
  });
});
