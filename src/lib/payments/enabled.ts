import { isEnabledFlag, paymentsGloballyEnabled } from "./flags";
import type { PaymentMethodCopyInput } from "./copy";

/**
 * Pure env-driven enablement checks for every payment rail.
 *
 * Kept dependency-free (no Payload/provider imports) so it can be used both by
 * the provider modules' `enabled()` hooks and by customer-facing copy builders
 * (email notifiers, cart/FAQ pages) without creating an import cycle through
 * `payload.config`. Each provider re-exports its own check from here.
 */

/**
 * Stripe is enabled when a secret key is present, unless a kill switch turns
 * it off. The global `PAYMENTS_ENABLED` switch is checked FIRST and wins over
 * `STRIPE_PAYMENTS_ENABLED` and the key. Only a canonical `true`/`1` (or an
 * unset/blank value, the default) keeps a flag on; any other explicit
 * non-empty value disables it.
 */
export function stripeEnabled(
  env: Record<string, string | undefined> = process.env
): boolean {
  if (!paymentsGloballyEnabled(env)) return false;
  if (!isEnabledFlag(env.STRIPE_PAYMENTS_ENABLED)) return false;
  return (env.STRIPE_SECRET_KEY ?? "").trim().length > 0;
}

/**
 * PayPal is enabled only when BOTH REST app credentials are present AND the
 * webhook id is configured AND the shared flags allow it. The global
 * `PAYMENTS_ENABLED` switch is checked FIRST (fail-closed: only `true`/`1` or
 * blank keeps payments on); then `PAYPAL_PAYMENTS_ENABLED` applies the same
 * rule to this rail (unset/blank defaults to enabled when credentials exist).
 *
 * `PAYPAL_WEBHOOK_ID` gates the rail too: without a verified-webhook backstop
 * a capture can succeed on the return trip and then fail to converge on
 * `markOrderPaid` (deadline expiry, transient error, client disconnect),
 * which would leave a charged order stuck in `pending`.
 */
export function paypalEnabled(
  env: Record<string, string | undefined> = process.env
): boolean {
  if (!paymentsGloballyEnabled(env)) return false;
  if (!isEnabledFlag(env.PAYPAL_PAYMENTS_ENABLED)) return false;
  const clientId = (env.PAYPAL_CLIENT_ID ?? "").trim();
  const clientSecret = (env.PAYPAL_CLIENT_SECRET ?? "").trim();
  if (clientId === "" || clientSecret === "") return false;
  return (env.PAYPAL_WEBHOOK_ID ?? "").trim() !== "";
}

/**
 * Interac e-Transfer is on by default (it needs no third-party credentials —
 * the receiving email is the whole configuration). The global
 * `PAYMENTS_ENABLED` switch is checked FIRST and disables it on any
 * non-canonical value. Only then does `INTERAC_ETRANSFER_ENABLED` apply: a
 * canonical `true`/`1` (or unset/blank, the default) keeps it on; any other
 * explicit non-empty value disables it. Same fail-closed semantics as
 * `stripeEnabled`. `INTERAC_ETRANSFER_EMAIL` overrides the receiver.
 */
export function interacEnabled(
  env: Record<string, string | undefined> = process.env
): boolean {
  if (!paymentsGloballyEnabled(env)) return false;
  return isEnabledFlag(env.INTERAC_ETRANSFER_ENABLED);
}

/**
 * Enabled rails in checkout/registry display order with their customer-facing
 * labels. Used by the email notifiers and copy builders.
 */
export function enabledPaymentMethods(
  env: Record<string, string | undefined> = process.env
): PaymentMethodCopyInput[] {
  const methods: PaymentMethodCopyInput[] = [];
  if (stripeEnabled(env)) {
    methods.push({ id: "stripe", label: "Card — Stripe" });
  }
  if (paypalEnabled(env)) {
    methods.push({ id: "paypal", label: "PayPal" });
  }
  if (interacEnabled(env)) {
    methods.push({ id: "interac", label: "Interac e-Transfer" });
  }
  return methods;
}
