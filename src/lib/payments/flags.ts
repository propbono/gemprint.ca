/**
 * Shared env flag parsing for payment rails.
 *
 * Every payment rail obeys the same fail-closed semantics:
 * 1. The global `PAYMENTS_ENABLED` switch is checked FIRST. Only a canonical
 *    truthy value (`true` / `1`, case-insensitive and trimmed) — or an unset /
 *    blank value, which means the default of enabled — keeps payments on. Any
 *    other explicit non-empty value (`false`, `0`, `off`, `no`, a typo, …)
 *    disables every rail regardless of the per-rail flag or credentials.
 * 2. Then the per-rail flag (`STRIPE_PAYMENTS_ENABLED`,
 *    `PAYPAL_PAYMENTS_ENABLED`, `INTERAC_ETRANSFER_ENABLED`) applies the same
 *    rule to its own rail (subject to the rail's own requirements, e.g.
 *    Stripe's secret key).
 */

/** True when an optional flag value means "enabled": unset/blank (the default) or a canonical truthy value. */
export function isEnabledFlag(value: string | undefined): boolean {
  if (value == null) return true;
  const normalized = value.trim().toLowerCase();
  if (normalized === "") return true;
  return normalized === "true" || normalized === "1";
}

/** True unless the global `PAYMENTS_ENABLED` flag explicitly disables payments. */
export function paymentsGloballyEnabled(
  env: Record<string, string | undefined> = process.env
): boolean {
  return isEnabledFlag(env.PAYMENTS_ENABLED);
}
