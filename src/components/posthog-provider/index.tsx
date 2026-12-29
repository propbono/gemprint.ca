"use client";

import { captureAttribution, withAttribution } from "@/lib/attribution";
import { getPostHog } from "@/lib/posthog-client";
import { usePathname, useSearchParams } from "next/navigation";
import { type ReactNode, Suspense, useEffect } from "react";

/**
 * Analytics provider. `posthog-js` is loaded lazily after the page goes idle
 * (see `@/lib/posthog-client`), so its ~80 KB chunk stays off the critical
 * path and `init` runs exactly once. Pageviews are captured manually so the
 * campaign attribution is attached to every event.
 */

type IdleWindow = Window & {
  requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  cancelIdleCallback?: (id: number) => void;
};

/** Run `fn` in the next idle slot (timeout fallback) and return a cancel. */
function scheduleIdle(fn: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const idleWindow = window as IdleWindow;
  if (typeof idleWindow.requestIdleCallback === "function") {
    const id = idleWindow.requestIdleCallback(fn, { timeout: 3000 });
    return () => idleWindow.cancelIdleCallback?.(id);
  }
  const id = window.setTimeout(fn, 1);
  return () => window.clearTimeout(id);
}

export function PostHogProvider({ children }: { children: ReactNode }) {
  useEffect(() => {
    // Persist any campaign attribution carried by the landing URL before the
    // first pageview is captured. Missing key = analytics disabled (no-op).
    captureAttribution(window.location.search);
    return scheduleIdle(() => {
      getPostHog().catch(() => {});
    });
  }, []);

  return (
    <>
      <SuspendedPostHogPageView />
      {children}
    </>
  );
}

function PostHogPageView() {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  useEffect(() => {
    if (!process.env.NEXT_PUBLIC_POSTHOG_KEY) return;
    const attribution = captureAttribution(window.location.search);
    let cancelled = false;
    const cancelIdle = scheduleIdle(() => {
      getPostHog()
        .then((posthog) => {
          if (cancelled || !posthog) return;
          let url = window.origin + pathname;
          const search = searchParams.toString();
          if (search) {
            url += `?${search}`;
          }
          posthog.capture(
            "$pageview",
            withAttribution({ $current_url: url }, attribution)
          );
        })
        .catch(() => {});
    });
    return () => {
      cancelled = true;
      cancelIdle();
    };
  }, [pathname, searchParams]);

  return null;
}

function SuspendedPostHogPageView() {
  return (
    <Suspense fallback={null}>
      <PostHogPageView />
    </Suspense>
  );
}
