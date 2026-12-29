import { readAttribution, withAttribution } from "./attribution";
import { getPostHog } from "./posthog-client";

/**
 * Capture a PostHog event with the visitor's stored campaign attribution
 * (`utm_*`, `gclid`) attached as properties.
 *
 * Safe to call from any client component: it no-ops when
 * `NEXT_PUBLIC_POSTHOG_KEY` is unset and never throws, so analytics can never
 * break the storefront. `posthog-js` is loaded lazily on first use (see
 * `posthog-client.ts`) — the event is captured once the client is ready.
 * Callers must only pass non-PII properties (product ids, quantities, amounts
 * — see `src/lib/analytics.ts`).
 */
export function captureEvent(
  event: string,
  properties: Record<string, unknown> = {}
): void {
  if (!process.env.NEXT_PUBLIC_POSTHOG_KEY) return;
  const payload = withAttribution(properties, readAttribution());
  getPostHog()
    .then((posthog) => {
      if (!posthog) return;
      try {
        posthog.capture(event, payload);
      } catch {
        // Analytics must never break the storefront.
      }
    })
    .catch(() => {
      // Analytics must never break the storefront.
    });
}
