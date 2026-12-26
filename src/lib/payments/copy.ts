/**
 * Pure customer-facing payment-method copy helpers.
 *
 * Derives the displayed rails from the enabled provider list (registry order),
 * so PayPal — or any future rail — only appears in customer copy when it is
 * actually enabled and configured. Kept dependency-free (no registry/Payload
 * import) so both server components and pure email templates can use it.
 */

export type PaymentMethodCopyInput = {
  id: string;
  label?: string | null;
};

/** Copy phrase for a provider id; falls back to the provider's own label. */
export function paymentMethodCopyLabel(
  id: string,
  label?: string | null
): string {
  switch (id.trim().toLowerCase()) {
    case "stripe":
      return "card via Stripe";
    case "paypal":
      return "PayPal";
    case "interac":
      return "Interac e-Transfer";
    default: {
      const trimmed = (label ?? "").trim();
      return trimmed !== "" ? trimmed : id.trim();
    }
  }
}

/** Join labels as an English list: "a", "a or b", "a, b, or c". */
export function joinPaymentMethods(labels: string[]): string {
  const items = labels.filter((label) => label.trim() !== "");
  if (items.length === 0) return "";
  if (items.length === 1) return items[0];
  if (items.length === 2) return `${items[0]} or ${items[1]}`;
  return `${items.slice(0, -1).join(", ")}, or ${items[items.length - 1]}`;
}

/**
 * Customer-facing summary of the enabled rails, e.g.
 * "card via Stripe, PayPal, or Interac e-Transfer", or `null` when none are
 * enabled.
 */
export function paymentMethodsSummary(
  methods: PaymentMethodCopyInput[]
): string | null {
  const labels = methods
    .map((method) => paymentMethodCopyLabel(method.id, method.label))
    .filter((label) => label !== "");
  if (labels.length === 0) return null;
  return joinPaymentMethods(labels);
}

/**
 * Fallback copy used when a renderer is not given the enabled-rail list (pure
 * template tests, older callers): the historical Stripe/Interac wording.
 */
export const DEFAULT_PAYMENT_METHODS_SUMMARY =
  "card via Stripe or Interac e-Transfer";

/**
 * Generic wording used when the caller knows no online rail is currently
 * enabled (shop renders as quote-only, an invoice follows).
 */
export const NO_ENABLED_PAYMENT_METHODS_COPY =
  "Payment options are shown at checkout";

/** Summary for builders/notifiers: `null` when the list is explicitly empty. */
export function resolvePaymentMethodsSummary(
  methods: PaymentMethodCopyInput[] | undefined
): string | null {
  if (methods === undefined) return DEFAULT_PAYMENT_METHODS_SUMMARY;
  return paymentMethodsSummary(methods);
}
