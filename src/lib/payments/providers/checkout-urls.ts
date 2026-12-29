import { previewDeploymentOrigins } from "@/lib/site-url";
import type { PaymentStartContext } from "../types";

/**
 * Shared checkout URL building for the automatic payment rails.
 *
 * Stripe and PayPal both redirect the browser to the same storefront
 * confirmation page after starting a payment, and both resolve the origin the
 * same way (request origin first, a non-develop preview deployment's own
 * origin, then `NEXT_PUBLIC_BASE_URL`, then a local dev fallback). Keeping
 * that resolution and the confirmation/cancel URL pair here means the two
 * providers never drift on the return URL contract.
 */

/** The origin used to build absolute return/cancel URLs. */
export function checkoutOrigin(
  ctx: PaymentStartContext,
  env: Record<string, string | undefined> = process.env
): string {
  const previewOrigin = previewDeploymentOrigins(env)[0];
  const candidate =
    ctx.requestOrigin?.trim() ||
    previewOrigin ||
    env.NEXT_PUBLIC_BASE_URL?.trim() ||
    "http://localhost:3000";
  return candidate.replace(/\/+$/, "");
}

/** The confirmation return URL and its `cancelled=1` cancel variant. */
export function checkoutConfirmationUrls(
  origin: string,
  orderNumber: string
): { confirm: string; cancel: string } {
  const confirm = `${origin}/checkout/confirmation?order=${encodeURIComponent(
    orderNumber
  )}`;
  return { confirm, cancel: `${confirm}&cancelled=1` };
}
