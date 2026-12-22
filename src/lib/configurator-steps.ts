import type { StorefrontOptionGroup } from "./storefront";

/**
 * Canonical product-configurator steps (rebuild kit v2 order, captain-corrected):
 *
 *   1 Size → 2 Paper & finish → 3 Printed sides → 4 Turnaround
 *   → 5 Quantity → 6 Artwork
 *
 * Every product renders those six steps in that exact order. The SKU-specific
 * option groups SinaLite adds (coating, corners, folds, grommets, hemming,
 * stands, parts, numbering, …) are finishing options, so they live inside the
 * "Paper & finish" step as labelled sub-groups rather than inventing extra
 * steps that would push the numbering away from the kit.
 *
 * Pure mapping (no React) so the ordering is unit-testable.
 */

export type ConfiguratorStep =
  | { kind: "size"; group: StorefrontOptionGroup }
  | {
      kind: "finish";
      finishLabel: string | null;
      groups: StorefrontOptionGroup[];
    }
  | { kind: "sides"; group: StorefrontOptionGroup }
  | { kind: "quantity" }
  | { kind: "turnaround"; group: StorefrontOptionGroup }
  | { kind: "artwork" };

const QUANTITY_GROUP = "qty";

/** Order of the finishing sub-groups inside the "Paper & finish" step. */
const FINISH_GROUP_ORDER = [
  "Coating",
  "Parts",
  "Fold Type",
  "Do you have a folding sample?",
  "Scoring",
  "Bundling",
  "Round Corners",
  "Rounded Corners",
  "Grommets",
  "Hemming",
  "H-Stand Compatible",
  "Need H Stand",
  "Includes Metal Stand",
  "Variable Numbering",
];

function isSizeGroup(group: StorefrontOptionGroup): boolean {
  return group.group.toLowerCase() === "size";
}

function isSidesGroup(group: StorefrontOptionGroup): boolean {
  const key = group.group.toLowerCase();
  return key === "stock" || key === "sides";
}

function isTurnaroundGroup(group: StorefrontOptionGroup): boolean {
  return (
    group.group.toLowerCase() === "turnaround" ||
    (group.label ?? "").toLowerCase().includes("turnaround")
  );
}

function finishGroupRank(group: StorefrontOptionGroup): number {
  const label = group.label ?? group.group;
  const byKey = FINISH_GROUP_ORDER.indexOf(group.group);
  if (byKey !== -1) return byKey;
  const byLabel = FINISH_GROUP_ORDER.indexOf(label);
  if (byLabel !== -1) return byLabel;
  return FINISH_GROUP_ORDER.length;
}

/**
 * Ordered configurator steps for a product.
 *
 * A canonical step is omitted only when its option group is absent (and the
 * "Paper & finish" step only when the product has neither a finish label nor
 * any finishing group), so the numbering stays as close to the kit as the
 * product's data allows.
 */
export function configuratorSteps(
  optionGroups: StorefrontOptionGroup[] | null | undefined,
  finishLabel?: string | null
): ConfiguratorStep[] {
  const remaining = (optionGroups ?? []).filter(
    (group) => group.group !== QUANTITY_GROUP
  );

  const take = (
    predicate: (group: StorefrontOptionGroup) => boolean
  ): StorefrontOptionGroup | null => {
    const index = remaining.findIndex(predicate);
    if (index === -1) return null;
    return remaining.splice(index, 1)[0] ?? null;
  };

  const size = take(isSizeGroup);
  const sides = take(isSidesGroup);
  const turnaround = take(isTurnaroundGroup);

  const finishGroups = [...remaining].sort(
    (a, b) => finishGroupRank(a) - finishGroupRank(b)
  );

  const steps: ConfiguratorStep[] = [];
  if (size) steps.push({ kind: "size", group: size });
  if (finishLabel || finishGroups.length > 0) {
    steps.push({
      kind: "finish",
      finishLabel: finishLabel ?? null,
      groups: finishGroups,
    });
  }
  if (sides) steps.push({ kind: "sides", group: sides });
  if (turnaround) steps.push({ kind: "turnaround", group: turnaround });
  steps.push({ kind: "quantity" });
  steps.push({ kind: "artwork" });
  return steps;
}

/** Step titles, matching kit v2's wording. */
export const STEP_TITLES = {
  size: "Size",
  finish: "Paper & finish",
  sides: "Printed sides",
  turnaround: "Turnaround",
  quantity: "Quantity",
  artwork: "Artwork",
} as const;
