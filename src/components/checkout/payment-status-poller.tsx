"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** How often the pending confirmation page refreshes its server data. */
export const PAYMENT_STATUS_POLL_INTERVAL_MS = 2500;

/** Stop refreshing after this long so a stuck order does not poll forever. */
export const PAYMENT_STATUS_POLL_MAX_MS = 30_000;

/**
 * Bounded client poller for the confirmation page: while an automatic payment
 * (Stripe or PayPal) is still pending, refresh the server component every
 * ~2.5s so a lagging confirmation updates the page without a manual reload.
 * Stops after
 * ~30s or as soon as the page re-renders it with `active={false}` (paid).
 */
export function PaymentStatusPoller({
  active,
  intervalMs = PAYMENT_STATUS_POLL_INTERVAL_MS,
  maxDurationMs = PAYMENT_STATUS_POLL_MAX_MS,
}: {
  active: boolean;
  intervalMs?: number;
  maxDurationMs?: number;
}) {
  const router = useRouter();

  useEffect(() => {
    if (!active) return;

    const startedAt = Date.now();
    const interval = setInterval(() => {
      if (Date.now() - startedAt >= maxDurationMs) {
        clearInterval(interval);
        return;
      }
      router.refresh();
    }, intervalMs);
    const stop = setTimeout(() => clearInterval(interval), maxDurationMs);

    return () => {
      clearInterval(interval);
      clearTimeout(stop);
    };
  }, [active, intervalMs, maxDurationMs, router]);

  return null;
}
