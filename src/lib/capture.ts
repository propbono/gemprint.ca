import posthog from "posthog-js";
import { readAttribution, withAttribution } from "./attribution";

/**
 * Capture a PostHog event with the visitor's stored campaign attribution
 * (`utm_*`, `gclid`) attached as properties.
 *
 * Safe to call from any client component: it no-ops when
 * `NEXT_PUBLIC_POSTHOG_KEY` is unset and never throws, so analytics can never
 * break the storefront. Callers must only pass non-PII properties (product
 * ids, quantities, amounts — see `src/lib/analytics.ts`).
 */
export function captureEvent(
  event: string,
  properties: Record<string, unknown> = {}
): void {
  if (!process.env.NEXT_PUBLIC_POSTHOG_KEY) return;
  try {
    posthog.capture(event, withAttribution(properties, readAttribution()));
  } catch {
    // Analytics must never break the storefront.
  }
}
