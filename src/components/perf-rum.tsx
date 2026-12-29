"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef } from "react";

/**
 * Tiny performance-RUM mount: lazily imports the observer wiring after the
 * page goes idle, then reports soft navigations on route changes. Renders
 * nothing and never blocks hydration/LCP.
 */

type IdleWindow = Window & {
  requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  cancelIdleCallback?: (id: number) => void;
};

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

type PerfRumClient = typeof import("@/lib/perf-rum-client");

function PerfRumInner() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const clientRef = useRef<PerfRumClient | null>(null);
  const previousRef = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const cancelIdle = scheduleIdle(() => {
      import("@/lib/perf-rum-client")
        .then((mod) => {
          if (cancelled) return;
          clientRef.current = mod;
          mod.startPerfRum();
        })
        .catch(() => {
          // RUM must never affect the storefront.
        });
    });
    return () => {
      cancelled = true;
      cancelIdle();
      clientRef.current?.stopPerfRum();
      clientRef.current = null;
    };
  }, []);

  useEffect(() => {
    const current = `${pathname}?${searchParams.toString()}`;
    if (previousRef.current === null) {
      previousRef.current = current;
      return;
    }
    if (previousRef.current === current) return;
    previousRef.current = current;
    clientRef.current?.reportSoftNavigation(pathname);
  }, [pathname, searchParams]);

  return null;
}

export function PerfRum() {
  return (
    <Suspense fallback={null}>
      <PerfRumInner />
    </Suspense>
  );
}
