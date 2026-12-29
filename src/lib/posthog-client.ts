import type { PostHog } from "posthog-js";

/**
 * Lazy, once-only PostHog client for the browser.
 *
 * `posthog-js` is ~79 KB gzipped. Importing it statically (as `capture.ts`,
 * the provider, the footer and the posthog button used to) put that chunk in
 * the initial bundle of every route, competing with the LCP image. This module
 * keeps the library behind a dynamic import: nothing loads until the first
 * `getPostHog()` call, and `init` runs exactly once no matter how many
 * callers ask for the client (which also fixes the duplicate
 * `[PostHog.js] You have already initialized PostHog!` warning).
 *
 * With `NEXT_PUBLIC_POSTHOG_KEY` unset (tests, preview builds without
 * analytics) it resolves `null` without importing anything.
 */
let clientPromise: Promise<PostHog | null> | null = null;

function initPostHog(posthog: PostHog, key: string): void {
  posthog.init(key, {
    api_host: "/ingest",
    ui_host: "https://us.posthog.com",
    capture_pageview: false, // We capture pageviews manually
    capture_pageleave: true, // Enable pageleave capture
    save_campaign_params: false, // Attribution is attached explicitly via withAttribution
    // Features this storefront does not use; each pulls extra remote scripts
    // (surveys.js ~52 KB, dead-clicks-autocapture.js ~10 KB).
    disable_surveys: true,
    capture_dead_clicks: false,
    // The heatmaps extension creates its own dead-clicks autocapture that is
    // always enabled (ignoring `capture_dead_clicks`) and loads
    // dead-clicks-autocapture.js whenever heatmaps are on server-side. This
    // storefront does not use heatmaps, so disable them explicitly.
    capture_heatmaps: false,
    debug: process.env.NODE_ENV === "development",
  });
}

/**
 * Resolve the initialised PostHog client, loading and initialising it on the
 * first call. Never throws and never rejects: analytics must never break the
 * storefront, so failures resolve `null`.
 */
export function getPostHog(): Promise<PostHog | null> {
  const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
  if (!key) return Promise.resolve(null);
  clientPromise ??= import("posthog-js")
    .then((mod) => {
      const posthog = mod.default;
      initPostHog(posthog, key);
      return posthog;
    })
    .catch(() => {
      // Allow a later call to retry a failed chunk load.
      clientPromise = null;
      return null;
    });
  return clientPromise;
}
