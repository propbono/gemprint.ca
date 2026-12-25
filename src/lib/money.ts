/**
 * Shared money helpers.
 *
 * Dependency-free so every pricing surface (checkout, cart, design fees,
 * analytics, payments, admin, emails) can import the same rounding semantics
 * without pulling in Payload, SinaLite or React.
 */

/**
 * Round half-up to the nearest cent (avoids 0.1 + 0.2 float drift).
 * Non-finite input (NaN, ±Infinity) yields 0.
 */
export function roundMoney(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}
