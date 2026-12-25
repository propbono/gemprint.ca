/**
 * Shared env kill-switch parsing for payment rails.
 *
 * Every payment rail obeys the same precedence and semantics:
 * 1. The global `PAYMENTS_ENABLED` kill switch is checked FIRST: `false` / `0`
 *    (case-insensitive, trimmed) disables every rail regardless of the
 *    per-rail flag or credentials.
 * 2. Then the per-rail flag (`STRIPE_PAYMENTS_ENABLED`,
 *    `INTERAC_ETRANSFER_ENABLED`): `false` / `0` disables that rail; unset or
 *    any other value leaves it enabled (subject to the rail's own
 *    requirements, e.g. Stripe's secret key).
 */

/** True when a dark-kill flag value explicitly turns the rail off. */
export function isKillSwitchEngaged(value: string | undefined): boolean {
  if (value == null) return false;
  const normalized = value.trim().toLowerCase();
  return normalized === "false" || normalized === "0";
}

/** True unless the global `PAYMENTS_ENABLED` kill switch is engaged. */
export function paymentsGloballyEnabled(
  env: Record<string, string | undefined> = process.env
): boolean {
  return !isKillSwitchEngaged(env.PAYMENTS_ENABLED);
}
