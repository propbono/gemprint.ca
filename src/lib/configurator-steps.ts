import type { StorefrontOptionGroup } from "./storefront";

/**
 * Product-configurator steps, built entirely from Payload data.
 *
 * Every option group the product stores becomes its own numbered step in the
 * stored order, titled by the group's `label` (falling back to the SinaLite
 * `group` key only when the label is empty). The `qty` group renders as the
 * Quantity step at its stored position; the Artwork step is always last. The
 * Paper & Finish step is rendered from the product's `paperFinish` field and
 * inserted right after the Size group (or first when the product has no Size
 * group); when `paperFinish` is empty the step is omitted entirely rather than
 * showing a title with no content.
 *
 * Pure mapping (no React) so the ordering is unit-testable.
 */

export type ConfiguratorStep =
  | { kind: "option"; group: StorefrontOptionGroup }
  | { kind: "quantity" }
  | { kind: "paper-finish"; label: string }
  | { kind: "artwork" };

const QUANTITY_GROUP = "qty";

/** True when the group is the product's quantity (price-break) group. */
export function isQuantityGroup(group: StorefrontOptionGroup): boolean {
  return group.group === QUANTITY_GROUP;
}

/** True when the group is the product's size group. */
function isSizeGroup(group: StorefrontOptionGroup): boolean {
  return group.group.toLowerCase() === "size";
}

/**
 * Ordered configurator steps for a product, derived from its stored option
 * groups. `paperFinish` is the product's Paper & Finish label (e.g.
 * "14pt + AQ"); empty/null omits the Paper & Finish step.
 */
export function configuratorSteps(
  optionGroups: StorefrontOptionGroup[] | null | undefined,
  paperFinish?: string | null
): ConfiguratorStep[] {
  const steps: ConfiguratorStep[] = (optionGroups ?? []).map((group) =>
    isQuantityGroup(group) ? { kind: "quantity" } : { kind: "option", group }
  );

  const label = (paperFinish ?? "").trim();
  if (label) {
    const sizeIndex = steps.findIndex(
      (step) => step.kind === "option" && isSizeGroup(step.group)
    );
    const insertAt = sizeIndex === -1 ? 0 : sizeIndex + 1;
    steps.splice(insertAt, 0, { kind: "paper-finish", label });
  }

  steps.push({ kind: "artwork" });
  return steps;
}

/** Titles for the configurator's synthetic (non option-group) steps. */
export const STEP_TITLES = {
  paperFinish: "Paper & Finish",
  quantity: "Quantity",
  artwork: "Artwork",
} as const;
