import type { PaymentProvider, PaymentProviderId } from "./types";

/**
 * In-memory provider registry.
 *
 * Adding a rail = register one provider here; no other code changes. Checkout
 * resolves a rail via `getPaymentProvider(id)` and the webhook router resolves
 * it by route param — both read from this registry only, never from provider
 * modules directly.
 *
 * No provider is registered in this slice (Stripe arrives next), so
 * `getEnabledPaymentProviders()` is empty and the webhook route returns 404
 * until a rail is wired up.
 */

const registry = new Map<PaymentProviderId, PaymentProvider>();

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

/** Test/teardown only: empty the registry. */
export function resetPaymentProviders(): void {
  registry.clear();
}
