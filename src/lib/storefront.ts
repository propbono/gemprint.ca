/**
 * Storefront feature flag + pure pricing helpers.
 *
 * Everything in this module is side-effect free so it can be unit-tested in
 * isolation (no Payload, no SinaLite, no database). The live price endpoint
 * (`src/app/api/storefront/price/route.ts`) and the product pages build on top
 * of these helpers.
 */

export type StorefrontOption = {
  optionId: number;
  value: string;
};

export type StorefrontOptionGroup = {
  group: string;
  label?: string | null;
  values?: StorefrontOption[] | null;
};

export type StorefrontVariant = {
  name: string;
  sinaLiteProductId: string;
  basePrice?: number | null;
  minQuantity?: number | null;
  maxQuantity?: number | null;
  optionGroups?: StorefrontOptionGroup[] | null;
};

export type StorefrontProduct = {
  id: number;
  name: string;
  slug: string;
  sinaLiteBasePrice?: number | null;
  markup?: number | null;
  variants?: StorefrontVariant[] | null;
};

const QUANTITY_GROUP = "qty";

/**
 * Fallback markup applied when the `pricing` global is unreachable or has no
 * `defaultMarkup`. This is the single source of truth for the no-DB fallback,
 * matching the Payload `pricing.defaultMarkup` field default.
 */
export const DEFAULT_MARKUP = 1.6;

/**
 * The storefront is opt-in. With the flag off the new product routes 404 and
 * the existing category pages keep their pre-storefront behaviour.
 */
export function isStorefrontEnabled(
  env: Record<string, string | undefined> = process.env
): boolean {
  const raw = env.STOREFRONT_ENABLED;
  return raw === "true" || raw === "1";
}

/**
 * A product's per-SKU `markup` wins; otherwise the `pricing` global's
 * `defaultMarkup` applies.
 */
export function resolveMarkup(
  productMarkup: number | null | undefined,
  defaultMarkup: number
): number {
  return productMarkup ?? defaultMarkup;
}

/**
 * The storefront price is `round(sinaLitePrice × markup)`. `Math.round` is
 * defined on the integer boundary; this is the single place the formula lives
 * so the endpoint, the pages and the tests all share it.
 */
export function computeStorefrontPrice(
  sinaLitePrice: number,
  markup: number
): number {
  return Math.round(sinaLitePrice * markup);
}

/**
 * The "from" price shown on category pages and in JSON-LD, computed from the
 * product's minimum-configuration SinaLite base price and the resolved markup.
 */
export function productFromPrice(
  product: Pick<StorefrontProduct, "sinaLiteBasePrice" | "markup">,
  defaultMarkup: number
): number | null {
  const base = product.sinaLiteBasePrice;
  if (base == null || !Number.isFinite(base)) return null;
  return computeStorefrontPrice(
    base,
    resolveMarkup(product.markup, defaultMarkup)
  );
}

/**
 * The quantity selector is a list of price-break steps, not a free-text box.
 * Steps come from the variant's `qty` option group, filtered to the variant's
 * `minQuantity`/`maxQuantity` and sorted numerically.
 */
export function priceBreakSteps(
  variant: Pick<
    StorefrontVariant,
    "optionGroups" | "minQuantity" | "maxQuantity"
  >
): number[] {
  const qtyGroup = variant.optionGroups?.find(
    (group) => group.group === QUANTITY_GROUP
  );
  if (!qtyGroup?.values) return [];
  const min = variant.minQuantity;
  const max = variant.maxQuantity;
  return qtyGroup.values
    .map((option) => Number(option.value))
    .filter((quantity) => Number.isFinite(quantity))
    .filter(
      (quantity) =>
        (min == null || quantity >= min) && (max == null || quantity <= max)
    )
    .sort((a, b) => a - b);
}

/** The SinaLite option id for a chosen price-break quantity. */
export function quantityOptionId(
  variant: Pick<StorefrontVariant, "optionGroups">,
  quantity: number
): number | null {
  const qtyGroup = variant.optionGroups?.find(
    (group) => group.group === QUANTITY_GROUP
  );
  if (!qtyGroup?.values) return null;
  const match = qtyGroup.values.find(
    (option) => Number(option.value) === quantity
  );
  return match ? match.optionId : null;
}

/**
 * True when every selected option id belongs to one of the variant's non-qty
 * groups, with no duplicates and at most one option per group. The qty group
 * is deliberately excluded: quantity is derived server-side from `quantity`,
 * so a client-supplied qty option id is rejected as unknown rather than
 * producing a SinaLite request with conflicting quantity options.
 */
export function hasValidOptionIds(
  variant: Pick<StorefrontVariant, "optionGroups">,
  optionIds: number[]
): boolean {
  const idToGroup = new Map<number, string>();
  for (const group of (variant.optionGroups ?? []).filter(
    (group) => group.group !== QUANTITY_GROUP
  )) {
    for (const option of group.values ?? []) {
      idToGroup.set(option.optionId, group.group);
    }
  }
  const seenIds = new Set<number>();
  const seenGroups = new Set<string>();
  for (const id of optionIds) {
    const group = idToGroup.get(id);
    if (group == null) return false;
    if (seenIds.has(id)) return false;
    if (seenGroups.has(group)) return false;
    seenIds.add(id);
    seenGroups.add(group);
  }
  return true;
}

export type PriceValidationResult =
  | { ok: true; optionIds: number[] }
  | { ok: false; error: string };

/**
 * Validates a chosen combination against a variant and returns the full
 * SinaLite option id list (selected options plus the quantity break). This is
 * the server-side quantity min/max boundary: a quantity outside the price
 * breaks is rejected here, never silently rounded or re-priced.
 */
export function validateCombination(
  variant: StorefrontVariant,
  optionIds: number[],
  quantity: number
): PriceValidationResult {
  if (!priceBreakSteps(variant).includes(quantity)) {
    return {
      ok: false,
      error: `quantity ${quantity} is not an available price break`,
    };
  }
  if (!hasValidOptionIds(variant, optionIds)) {
    return { ok: false, error: "one or more option ids are unknown" };
  }
  const qtyOptionId = quantityOptionId(variant, quantity);
  if (qtyOptionId == null) {
    return { ok: false, error: "quantity has no matching option" };
  }
  return { ok: true, optionIds: [...optionIds, qtyOptionId] };
}

/** The request shape the price endpoint accepts. No other fields are allowed. */
export const PRICE_REQUEST_FIELDS = [
  "productId",
  "variantId",
  "optionIds",
  "quantity",
] as const;

export type PriceRequestValidation =
  | { ok: true; body: Record<string, unknown> }
  | { ok: false; error: string };

/**
 * Rejects anything the client should not be sending — most importantly an
 * amount. The client may only send ids + quantity; the server recomputes the
 * price. Any extra field (amount, price, total, ...) is refused outright.
 */
export function validatePriceRequestShape(
  body: unknown
): PriceRequestValidation {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { ok: false, error: "request body must be a JSON object" };
  }
  const record = body as Record<string, unknown>;
  const unknownFields = Object.keys(record).filter(
    (key) =>
      !PRICE_REQUEST_FIELDS.includes(
        key as (typeof PRICE_REQUEST_FIELDS)[number]
      )
  );
  if (unknownFields.length > 0) {
    return {
      ok: false,
      error: `unexpected field(s): ${unknownFields.join(", ")}`,
    };
  }
  return { ok: true, body: record };
}
