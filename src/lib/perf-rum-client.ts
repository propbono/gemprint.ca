/**
 * Browser wiring for the small performance RUM module. Imported lazily after
 * the page goes idle so the observers never compete with hydration/LCP.
 *
 * - `long-animation-frame` (with a `longtask` fallback) → `perf_loaf`
 * - Event Timing interaction candidates (INP) → `perf_interaction`, with the
 *   correlated frame's script URL and render/style-layout split
 * - Soft navigations (search typeahead/submit and click/keydown interactions)
 *   → `perf_soft_navigation`
 * - LCP / CLS attribution flushed once when the page is hidden → `perf_lcp`,
 *   `perf_cls`
 *
 * Everything is feature-detected; unsupported browsers are a silent no-op and
 * events are capped per page (see `PERF_RUM_LIMITS`).
 */

import { captureEvent } from "./capture";
import {
  type EventTimingLike,
  type LoafLike,
  PERF_RUM_EVENTS,
  PERF_RUM_LIMITS,
  type LcpEntryLike,
  type LcpLike,
  buildSoftNavigationProps,
  findCorrelatedLoaf,
  lcpFromEntry,
  sanitizeRoutePath,
  shouldReportInteraction,
  shouldReportLoaf,
  summarizeCls,
  summarizeInteraction,
  summarizeLcp,
  summarizeLoaf,
} from "./perf-rum";
import {
  markSoftNavigationStart,
  takeSoftNavigationStart,
} from "./navigation-timing";

type LoafEntry = LoafLike & { entryType?: string };
type InteractionEntry = EventTimingLike & { entryType?: string };
type LayoutShiftEntry = PerformanceEntry & {
  value?: number;
  hadRecentInput?: boolean;
  sources?: Array<{ node?: Element | null }>;
};

let started = false;
let cleanups: Array<() => void> = [];
let loafBuffer: LoafEntry[] = [];
let loafReports = 0;
let interactionReports = 0;
let lcpEntry: LcpLike | null = null;
let clsValue = 0;
let clsWorst = 0;
let clsTarget: string | null = null;
let lcpReported = false;
let clsReported = false;
let currentPath = "/";

function resetState(): void {
  cleanups = [];
  loafBuffer = [];
  loafReports = 0;
  interactionReports = 0;
  lcpEntry = null;
  clsValue = 0;
  clsWorst = 0;
  clsTarget = null;
  lcpReported = false;
  clsReported = false;
}

function flushVitals(): void {
  if (!lcpReported && lcpEntry) {
    lcpReported = true;
    captureEvent(PERF_RUM_EVENTS.lcp, summarizeLcp(lcpEntry));
  }
  if (!clsReported && clsValue > 0) {
    clsReported = true;
    captureEvent(
      PERF_RUM_EVENTS.cls,
      summarizeCls({
        value: clsValue,
        worstShiftValue: clsWorst,
        targetTag: clsTarget,
      })
    );
  }
}

function observeLoaf(onEntry: (entry: LoafEntry) => void): (() => void) | null {
  try {
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        onEntry(entry as unknown as LoafEntry);
      }
    });
    observer.observe({
      type: "long-animation-frame",
      buffered: true,
    } as PerformanceObserverInit);
    return () => observer.disconnect();
  } catch {
    return null;
  }
}

function observeLongTaskFallback(
  onEntry: (entry: LoafEntry) => void
): (() => void) | null {
  try {
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        onEntry(entry as unknown as LoafEntry);
      }
    });
    observer.observe({ entryTypes: ["longtask"] });
    return () => observer.disconnect();
  } catch {
    return null;
  }
}

function startLoafObserver(): void {
  const handle = (entry: LoafEntry) => {
    loafBuffer.push(entry);
    if (loafBuffer.length > PERF_RUM_LIMITS.maxLoafBuffer) loafBuffer.shift();
    if (
      shouldReportLoaf(entry) &&
      loafReports < PERF_RUM_LIMITS.maxLoafReports
    ) {
      loafReports += 1;
      captureEvent(PERF_RUM_EVENTS.loaf, summarizeLoaf(entry));
    }
  };
  const cleanup = observeLoaf(handle) ?? observeLongTaskFallback(handle);
  if (cleanup) cleanups.push(cleanup);
}

function startInteractionObserver(): void {
  try {
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const interaction = entry as unknown as InteractionEntry;
        if (!shouldReportInteraction(interaction)) continue;
        if (interactionReports >= PERF_RUM_LIMITS.maxInteractionReports) {
          return;
        }
        interactionReports += 1;
        const loaf = findCorrelatedLoaf(loafBuffer, interaction);
        captureEvent(
          PERF_RUM_EVENTS.interaction,
          summarizeInteraction(interaction, loaf)
        );
      }
    });
    observer.observe({
      type: "event",
      buffered: true,
      durationThreshold: PERF_RUM_LIMITS.interactionMinDurationMs,
    } as PerformanceObserverInit);
    cleanups.push(() => observer.disconnect());
  } catch {
    // Event Timing unsupported: skip interaction candidates.
  }
}

function startLcpObserver(): void {
  try {
    const observer = new PerformanceObserver((list) => {
      const entries = list.getEntries();
      const last = entries[entries.length - 1] as unknown as
        | LcpEntryLike
        | undefined;
      if (last) lcpEntry = lcpFromEntry(last);
    });
    observer.observe({ type: "largest-contentful-paint", buffered: true });
    cleanups.push(() => observer.disconnect());
  } catch {
    // LCP observer unsupported.
  }
}

function startClsObserver(): void {
  try {
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const shift = entry as unknown as LayoutShiftEntry;
        if (shift.hadRecentInput) continue;
        const value = shift.value ?? 0;
        clsValue += value;
        if (value > clsWorst) {
          clsWorst = value;
          const node = shift.sources?.[0]?.node;
          clsTarget = node?.tagName ?? null;
        }
      }
    });
    observer.observe({ type: "layout-shift", buffered: true });
    cleanups.push(() => observer.disconnect());
  } catch {
    // Layout shift observer unsupported.
  }
}

function startVitalFlush(): void {
  const onVisibility = () => {
    if (document.visibilityState === "hidden") flushVitals();
  };
  const onPageHide = () => flushVitals();
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("pagehide", onPageHide);
  cleanups.push(() => {
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("pagehide", onPageHide);
  });
}

function startInteractionMarks(): void {
  const record = () => markSoftNavigationStart("interaction");
  const options: AddEventListenerOptions = { capture: true, passive: true };
  document.addEventListener("click", record, options);
  document.addEventListener("keydown", record, options);
  cleanups.push(() => {
    document.removeEventListener("click", record, options);
    document.removeEventListener("keydown", record, options);
  });
}

export function startPerfRum(): void {
  if (
    started ||
    typeof window === "undefined" ||
    typeof PerformanceObserver === "undefined"
  ) {
    return;
  }
  started = true;
  resetState();
  currentPath = sanitizeRoutePath(window.location.pathname);
  startInteractionMarks();
  startLoafObserver();
  startInteractionObserver();
  startLcpObserver();
  startClsObserver();
  startVitalFlush();
}

export function stopPerfRum(): void {
  if (!started) return;
  for (const cleanup of cleanups) {
    try {
      cleanup();
    } catch {
      // Cleanup must never throw.
    }
  }
  resetState();
  started = false;
}

/**
 * Report a soft navigation when the route (pathname) changes. Uses the last
 * interaction/search mark as the start; stale marks are ignored.
 */
export function reportSoftNavigation(pathname: string): void {
  const toPath = sanitizeRoutePath(pathname);
  const fromPath = currentPath;
  currentPath = toPath;
  const mark = takeSoftNavigationStart();
  if (!mark) return;
  const now = performance.now();
  if (now - mark.at > PERF_RUM_LIMITS.softNavigationStaleMs) return;
  captureEvent(
    PERF_RUM_EVENTS.softNavigation,
    buildSoftNavigationProps({
      trigger: mark.trigger,
      fromPath,
      toPath,
      durationMs: now - mark.at,
    })
  );
}
