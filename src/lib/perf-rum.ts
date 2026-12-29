/**
 * Pure helpers for the lightweight client performance RUM observers
 * (LoAF, Event Timing/INP candidates, soft navigations, LCP/CLS attribution).
 * No browser APIs and no analytics imports live here so the property shapes
 * are unit-testable in isolation.
 */

export const PERF_RUM_EVENTS = {
  loaf: "perf_loaf",
  interaction: "perf_interaction",
  softNavigation: "perf_soft_navigation",
  lcp: "perf_lcp",
  cls: "perf_cls",
} as const;

export type PerfRumEvent =
  (typeof PERF_RUM_EVENTS)[keyof typeof PERF_RUM_EVENTS];

export const PERF_RUM_LIMITS = {
  /** Report animation frames at or above this duration. */
  loafMinDurationMs: 50,
  /** Report interactions at or above this duration (INP candidates). */
  interactionMinDurationMs: 40,
  /** Cap per-page event volume so RUM never competes with the app. */
  maxLoafReports: 20,
  maxInteractionReports: 20,
  /** Correlated LoAF ring buffer size. */
  maxLoafBuffer: 20,
  /** A soft-navigation mark older than this is stale and ignored. */
  softNavigationStaleMs: 10_000,
  /** Cap URL/function/path fields sent to analytics. */
  maxUrlLength: 180,
} as const;

function compact(properties: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(properties)) {
    if (value === null || value === undefined) continue;
    if (typeof value === "string" && value.trim() === "") continue;
    result[key] = value;
  }
  return result;
}

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Round a millisecond value to one decimal place (keeps payloads compact). */
export function roundMs(value: number): number {
  return Math.round(value * 10) / 10;
}

function truncate(value: string): string {
  return value.length <= PERF_RUM_LIMITS.maxUrlLength
    ? value
    : value.slice(0, PERF_RUM_LIMITS.maxUrlLength);
}

/**
 * Reduce a resource/script URL to its origin-less path, dropping query and
 * hash (search terms/free text must never leave the browser via RUM).
 */
export function sanitizeResourcePath(
  url: string | null | undefined
): string | null {
  if (!url) return null;
  const cleaned = url.split(/[?#]/)[0]?.trim();
  if (!cleaned) return null;
  try {
    const parsed = new URL(cleaned, "https://gemprint.ca");
    return truncate(parsed.pathname || "/");
  } catch {
    return truncate(cleaned);
  }
}

/** Normalise a route path for soft-navigation reporting (pathname only). */
export function sanitizeRoutePath(path: string): string {
  const cleaned = sanitizeResourcePath(path);
  if (!cleaned) return "/";
  return cleaned.startsWith("/") ? cleaned : `/${cleaned}`;
}

export type LoafScript = {
  sourceURL?: string | null;
  sourceFunctionName?: string | null;
  invoker?: string | null;
  invokerType?: string | null;
  duration?: number | null;
  forcedStyleAndLayoutDuration?: number | null;
};

export type LoafLike = {
  startTime?: number;
  duration: number;
  blockingDuration?: number;
  renderStart?: number;
  styleAndLayoutStart?: number;
  scripts?: LoafScript[];
};

export type EventTimingLike = {
  name?: string;
  startTime: number;
  duration: number;
  processingStart?: number;
  processingEnd?: number;
  interactionId?: number;
};

export function shouldReportLoaf(entry: LoafLike): boolean {
  return (
    (finiteNumber(entry.duration) ?? 0) >= PERF_RUM_LIMITS.loafMinDurationMs
  );
}

export function shouldReportInteraction(entry: EventTimingLike): boolean {
  return (
    (entry.interactionId ?? 0) > 0 &&
    (finiteNumber(entry.duration) ?? 0) >=
      PERF_RUM_LIMITS.interactionMinDurationMs
  );
}

function primaryScript(scripts: LoafScript[]): LoafScript | null {
  let best: LoafScript | null = null;
  let bestDuration = -1;
  for (const script of scripts) {
    const duration = finiteNumber(script.duration) ?? 0;
    if (duration > bestDuration) {
      best = script;
      bestDuration = duration;
    }
  }
  return best;
}

/**
 * Summarise a Long Animation Frame: total duration, blocking time, the
 * render/style-and-layout split, and the longest script's sanitized URL.
 */
export function summarizeLoaf(entry: LoafLike): Record<string, unknown> {
  const start = finiteNumber(entry.startTime) ?? 0;
  const duration = finiteNumber(entry.duration) ?? 0;
  const end = start + duration;
  const renderStart = finiteNumber(entry.renderStart);
  const styleLayoutStart = finiteNumber(entry.styleAndLayoutStart);
  const scripts = entry.scripts ?? [];
  const scriptMs = scripts.reduce(
    (sum, script) => sum + (finiteNumber(script.duration) ?? 0),
    0
  );
  const longest = primaryScript(scripts);
  return compact({
    duration_ms: roundMs(duration),
    blocking_ms:
      entry.blockingDuration == null
        ? undefined
        : roundMs(finiteNumber(entry.blockingDuration) ?? 0),
    render_start_ms:
      renderStart != null && renderStart > 0 && renderStart >= start
        ? roundMs(renderStart - start)
        : undefined,
    style_layout_ms:
      styleLayoutStart != null &&
      styleLayoutStart > 0 &&
      styleLayoutStart >= start
        ? roundMs(Math.max(0, end - styleLayoutStart))
        : undefined,
    script_ms: scripts.length > 0 ? roundMs(scriptMs) : undefined,
    script_url: sanitizeResourcePath(longest?.sourceURL),
    invoker: longest?.invokerType ?? longest?.invoker ?? undefined,
  });
}

/** Pick the LoAF entry that overlaps an event-timing entry the most. */
export function findCorrelatedLoaf<T extends LoafLike>(
  loafs: readonly T[],
  entry: { startTime: number; duration: number }
): T | null {
  const start = entry.startTime;
  const end = start + Math.max(0, entry.duration);
  let best: T | null = null;
  let bestOverlap = 0;
  for (const loaf of loafs) {
    const loafStart = finiteNumber(loaf.startTime) ?? 0;
    const loafEnd = loafStart + Math.max(0, finiteNumber(loaf.duration) ?? 0);
    const overlap = Math.min(end, loafEnd) - Math.max(start, loafStart);
    if (overlap > bestOverlap) {
      best = loaf;
      bestOverlap = overlap;
    }
  }
  return best;
}

/**
 * Summarise an Event Timing interaction (INP candidate): input delay,
 * processing and presentation split, plus the correlated frame's script URL
 * and render/style-layout split when a LoAF entry is available.
 */
export function summarizeInteraction(
  entry: EventTimingLike,
  loaf?: LoafLike | null
): Record<string, unknown> {
  const start = finiteNumber(entry.startTime) ?? 0;
  const duration = finiteNumber(entry.duration) ?? 0;
  const processingStart = finiteNumber(entry.processingStart) ?? start;
  const processingEnd =
    finiteNumber(entry.processingEnd) ??
    Math.max(processingStart, start + duration);
  const frame = loaf ? summarizeLoaf(loaf) : {};
  return compact({
    interaction_type: entry.name ?? "unknown",
    duration_ms: roundMs(duration),
    input_delay_ms: roundMs(Math.max(0, processingStart - start)),
    processing_ms: roundMs(Math.max(0, processingEnd - processingStart)),
    presentation_delay_ms: roundMs(
      Math.max(0, duration - (processingEnd - start))
    ),
    script_url: frame.script_url,
    render_start_ms: frame.render_start_ms,
    style_layout_ms: frame.style_layout_ms,
  });
}

export type SoftNavigationInput = {
  trigger: string;
  fromPath: string;
  toPath: string;
  durationMs: number;
};

export function buildSoftNavigationProps(
  input: SoftNavigationInput
): Record<string, unknown> {
  return compact({
    trigger: input.trigger,
    from_path: sanitizeRoutePath(input.fromPath),
    to_path: sanitizeRoutePath(input.toPath),
    duration_ms: roundMs(Math.max(0, input.durationMs)),
  });
}

export type LcpLike = {
  startTime: number;
  size?: number;
  url?: string | null;
  elementTag?: string | null;
};

export type LcpEntryLike = LcpLike & {
  entryType?: string;
  element?: { tagName?: string | null } | null;
};

/** Map a browser `largest-contentful-paint` entry to the summariser shape. */
export function lcpFromEntry(entry: LcpEntryLike): LcpLike {
  return {
    startTime: entry.startTime,
    size: entry.size,
    url: entry.url,
    elementTag: entry.element?.tagName ?? entry.elementTag ?? null,
  };
}

export function summarizeLcp(entry: LcpLike): Record<string, unknown> {
  return compact({
    value_ms: roundMs(finiteNumber(entry.startTime) ?? 0),
    size: finiteNumber(entry.size),
    element_tag: entry.elementTag?.toLowerCase() || undefined,
    element_url: sanitizeResourcePath(entry.url),
  });
}

export type ClsInput = {
  value: number;
  worstShiftValue?: number;
  targetTag?: string | null;
};

export function summarizeCls(input: ClsInput): Record<string, unknown> {
  const value = Math.max(0, finiteNumber(input.value) ?? 0);
  const worst = finiteNumber(input.worstShiftValue);
  return compact({
    value: Math.round(value * 1000) / 1000,
    worst_shift_value:
      worst == null ? undefined : Math.round(worst * 1000) / 1000,
    target_tag: input.targetTag?.toLowerCase() || undefined,
  });
}
