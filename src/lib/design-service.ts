/**
 * Design-service fees.
 *
 * "Design it for me" is a flat per-line add-on priced by the product's
 * category (CAD):
 *
 *   business cards $25 · flyers $40 · signs $40 · everything else $49
 *
 * The authoritative value is the category's `designFee` in Payload
 * (`product-categories.designFee`, editable in admin). When a category row has
 * no fee set, this module falls back to the standard launch fee for its slug
 * (or `DEFAULT_DESIGN_FEE`, $49, for anything else) so an existing catalogue
 * that has not been re-seeded still prices design correctly.
 *
 * Pure and dependency-free so both the server quote and the client UI can use
 * it; the server always re-computes the fee from the category record at
 * checkout and never trusts a client-supplied amount.
 */

/** Fallback fee for any category without a stored fee (CAD). */
export const DEFAULT_DESIGN_FEE = 49;

/** Captain's standard design fee by category slug (CAD). */
export const DESIGN_FEE_BY_SLUG: Record<string, number> = {
  "business-cards": 25,
  flyers: 40,
  "real-estate-signs": 40,
  "banners-signage": 40,
};

export type DesignFeeCategory =
  | {
      slug?: string | null;
      designFee?: number | null;
    }
  | null
  | undefined;

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Resolves the flat design fee (CAD) for a category:
 * 1. the category's stored `designFee` when it is a finite number >= 0
 *    (0 means design is free for that category — never overridden),
 * 2. otherwise the standard fee for its slug when known,
 * 3. otherwise `DEFAULT_DESIGN_FEE` (49).
 */
export function resolveDesignFee(category: DesignFeeCategory): number {
  const stored = category?.designFee;
  if (typeof stored === "number" && Number.isFinite(stored) && stored >= 0) {
    return roundMoney(stored);
  }
  const slug = category?.slug ?? null;
  if (slug && slug in DESIGN_FEE_BY_SLUG) {
    return DESIGN_FEE_BY_SLUG[slug];
  }
  return DEFAULT_DESIGN_FEE;
}

/** Display form: whole dollars as "$25", otherwise two decimals. */
export function formatDesignFee(fee: number): string {
  const safe = Number.isFinite(fee) && fee >= 0 ? fee : DEFAULT_DESIGN_FEE;
  return Number.isInteger(safe) ? `$${safe}` : `$${safe.toFixed(2)}`;
}

/** Normalises an arbitrary incoming fee (e.g. a client cart value) for display. */
export function normalizeDesignFee(fee: number | null | undefined): number {
  if (typeof fee === "number" && Number.isFinite(fee) && fee >= 0) {
    return roundMoney(fee);
  }
  return DEFAULT_DESIGN_FEE;
}
