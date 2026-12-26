import { paymentMethodsSummary } from "./copy";
import { interacProvider } from "./providers/interac";
import { paypalProvider } from "./providers/paypal";
import { stripeProvider } from "./providers/stripe";
import type {
  PaymentMethodOption,
  PaymentProvider,
  PaymentProviderId,
} from "./types";

/**
 * In-memory provider registry.
 *
 * Adding a rail = register one provider here; no other code changes. Checkout
 * resolves a rail via `getPaymentProvider(id)` and the webhook router resolves
 * it by route param — both read from this registry only, never from provider
 * modules directly.
 */

const registry = new Map<PaymentProviderId, PaymentProvider>();

registerPaymentProvider(stripeProvider);
registerPaymentProvider(paypalProvider);
registerPaymentProvider(interacProvider);

/** Register a provider. Throws if its id is already taken. */
export function registerPaymentProvider(provider: PaymentProvider): void {
  if (registry.has(provider.id)) {
    throw new Error(`Payment provider "${provider.id}" is already registered.`);
  }
  registry.set(provider.id, provider);
}

/** Resolve a provider by id, or `undefined` for an unknown/empty id. */
export function getPaymentProvider(
  id: string | null | undefined
): PaymentProvider | undefined {
  if (typeof id !== "string" || id.length === 0) return undefined;
  return registry.get(id);
}

/** The providers whose `enabled()` returns true. */
export function getEnabledPaymentProviders(): PaymentProvider[] {
  return [...registry.values()].filter((provider) => provider.enabled());
}

/** The full record of registered providers (enabled or not). */
export const providers: ReadonlyMap<PaymentProviderId, PaymentProvider> =
  registry;

/**
 * Serialize the enabled providers for the checkout UI. The client component
 * never receives the registry itself (it holds functions and server-only SDK
 * references), only this plain, serializable summary.
 */
export function getPaymentMethodOptions(): PaymentMethodOption[] {
  return getEnabledPaymentProviders().map((provider) => ({
    id: provider.id,
    label: provider.label,
    description: provider.description,
    mode: provider.mode,
  }));
}

/**
 * Customer-facing summary of the enabled rails, e.g. "card via Stripe,
 * PayPal, or Interac e-Transfer" — or `null` when no rail is enabled.
 */
export function getEnabledPaymentMethodSummary(): string | null {
  return paymentMethodsSummary(getPaymentMethodOptions());
}

/** Test/teardown only: empty the registry. */
export function resetPaymentProviders(): void {
  registry.clear();
}
