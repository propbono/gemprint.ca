"use client";

import { captureAttribution, withAttribution } from "@/lib/attribution";
import { usePathname, useSearchParams } from "next/navigation";
import posthog from "posthog-js";
import { PostHogProvider as PHProvider, usePostHog } from "posthog-js/react";
import { type ReactNode, Suspense, useEffect } from "react";

function initPostHog(): void {
  if (!process.env.NEXT_PUBLIC_POSTHOG_KEY) return;

  posthog.init(process.env.NEXT_PUBLIC_POSTHOG_KEY, {
    api_host: "/ingest",
    ui_host: "https://us.posthog.com",
    capture_pageview: false, // We capture pageviews manually
    capture_pageleave: true, // Enable pageleave capture
    save_campaign_params: false, // Attribution is attached explicitly via withAttribution
    debug: process.env.NODE_ENV === "development",
  });
}

export function PostHogProvider({ children }: { children: ReactNode }) {
  useEffect(() => {
    // Persist any campaign attribution carried by the landing URL before the
    // first pageview is captured. Missing key = analytics disabled (no-op).
    captureAttribution(window.location.search);
    initPostHog();
  }, []);

  return (
    <PHProvider client={posthog}>
      <SuspendedPostHogPageView />
      {children}
    </PHProvider>
  );
}

function PostHogPageView() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const posthog = usePostHog();

  useEffect(() => {
    // Ensure PostHog is initialized before the first capture: child effects
    // run before the parent provider effect, so a bare capture here would be
    // dropped while posthog-js is still unloaded.
    const attribution = captureAttribution(window.location.search);
    initPostHog();
    if (!process.env.NEXT_PUBLIC_POSTHOG_KEY) return;
    if (pathname && posthog) {
      let url = window.origin + pathname;
      const search = searchParams.toString();
      if (search) {
        url += `?${search}`;
      }
      posthog.capture(
        "$pageview",
        withAttribution({ $current_url: url }, attribution)
      );
    }
  }, [pathname, searchParams, posthog]);

  return null;
}

function SuspendedPostHogPageView() {
  return (
    <Suspense fallback={null}>
      <PostHogPageView />
    </Suspense>
  );
}
