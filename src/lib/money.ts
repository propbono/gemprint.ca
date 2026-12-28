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

/**
 * Parse a money value (a number or a decimal string) to a finite number, or
 * `null` when it is missing/blank/unparseable. Shared by the PayPal amount
 * parsing and the Wave amount reconciliation.
 */
export function parseMoneyValue(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed === "") return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}
