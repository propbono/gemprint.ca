import { describe, expect, it } from "vitest";
import {
  PERF_RUM_EVENTS,
  type EventTimingLike,
  type LoafLike,
  buildSoftNavigationProps,
  findCorrelatedLoaf,
  lcpFromEntry,
  roundMs,
  sanitizeResourcePath,
  sanitizeRoutePath,
  shouldReportInteraction,
  shouldReportLoaf,
  summarizeCls,
  summarizeInteraction,
  summarizeLcp,
  summarizeLoaf,
} from "./perf-rum";

describe("perf-rum event names and URL sanitising", () => {
  it("exposes the documented RUM event names", () => {
    expect(PERF_RUM_EVENTS).toEqual({
      loaf: "perf_loaf",
      interaction: "perf_interaction",
      softNavigation: "perf_soft_navigation",
      lcp: "perf_lcp",
      cls: "perf_cls",
    });
  });

  it("strips origin, query and hash from resource/script URLs", () => {
    expect(
      sanitizeResourcePath(
        "https://gemprint.ca/_next/static/chunks/app.js?v=1#hash"
      )
    ).toBe("/_next/static/chunks/app.js");
    expect(sanitizeResourcePath("webpack-internal:///./src/app.tsx")).toBe(
      "/src/app.tsx"
    );
    expect(sanitizeResourcePath("")).toBeNull();
    expect(sanitizeResourcePath(null)).toBeNull();
  });

  it("normalises route paths and drops search queries (never send free text)", () => {
    expect(sanitizeRoutePath("/search?q=business%20cards")).toBe("/search");
    expect(sanitizeRoutePath("print-products")).toBe("/print-products");
    expect(sanitizeRoutePath("")).toBe("/");
  });

  it("rounds millisecond metrics to one decimal", () => {
    expect(roundMs(12.345)).toBe(12.3);
    expect(roundMs(0)).toBe(0);
  });
});

describe("summarizeLoaf", () => {
  it("captures duration, blocking, render/style-layout split and the longest script URL", () => {
    const loaf: LoafLike = {
      startTime: 1000,
      duration: 130,
      blockingDuration: 80,
      renderStart: 1040,
      styleAndLayoutStart: 1100,
      scripts: [
        {
          sourceURL: "https://gemprint.ca/_next/static/chunks/small.js",
          duration: 10,
        },
        {
          sourceURL: "https://gemprint.ca/_next/static/chunks/big.js?x=1",
          duration: 70,
          invokerType: "event-listener",
        },
      ],
    };
    expect(summarizeLoaf(loaf)).toEqual({
      duration_ms: 130,
      blocking_ms: 80,
      render_start_ms: 40,
      style_layout_ms: 30,
      script_ms: 80,
      script_url: "/_next/static/chunks/big.js",
      invoker: "event-listener",
    });
  });

  it("omits unavailable split fields and works without scripts", () => {
    expect(summarizeLoaf({ duration: 55 })).toEqual({ duration_ms: 55 });
  });
});

describe("interaction (INP candidate) summarising", () => {
  const event: EventTimingLike = {
    name: "pointerdown",
    startTime: 2000,
    duration: 120,
    processingStart: 2030,
    processingEnd: 2080,
    interactionId: 5,
  };

  it("only reports real interactions at or above the threshold", () => {
    expect(shouldReportInteraction(event)).toBe(true);
    expect(
      shouldReportInteraction({ ...event, duration: 39, interactionId: 5 })
    ).toBe(false);
    expect(
      shouldReportInteraction({ ...event, duration: 200, interactionId: 0 })
    ).toBe(false);
  });

  it("only reports long animation frames at or above the threshold", () => {
    expect(shouldReportLoaf({ duration: 50 })).toBe(true);
    expect(shouldReportLoaf({ duration: 49 })).toBe(false);
  });

  it("splits input delay, processing and presentation, and attaches the correlated frame", () => {
    const loaf: LoafLike = {
      startTime: 2040,
      duration: 90,
      renderStart: 2050,
      styleAndLayoutStart: 2100,
      scripts: [
        {
          sourceURL: "https://gemprint.ca/_next/static/chunks/interaction.js",
          duration: 60,
        },
      ],
    };
    expect(findCorrelatedLoaf([loaf], event)).toBe(loaf);
    expect(summarizeInteraction(event, loaf)).toEqual({
      interaction_type: "pointerdown",
      duration_ms: 120,
      input_delay_ms: 30,
      processing_ms: 50,
      presentation_delay_ms: 40,
      script_url: "/_next/static/chunks/interaction.js",
      render_start_ms: 10,
      style_layout_ms: 30,
    });
  });

  it("picks the LoAF frame with the largest overlap and returns null when none overlap", () => {
    const early: LoafLike = { startTime: 1900, duration: 110 };
    const overlapping: LoafLike = { startTime: 2040, duration: 90 };
    expect(findCorrelatedLoaf([early, overlapping], event)).toBe(overlapping);
    expect(
      findCorrelatedLoaf([{ startTime: 4000, duration: 80 }], event)
    ).toBeNull();
  });

  it("summarises an interaction without a frame", () => {
    expect(summarizeInteraction(event)).toEqual({
      interaction_type: "pointerdown",
      duration_ms: 120,
      input_delay_ms: 30,
      processing_ms: 50,
      presentation_delay_ms: 40,
    });
  });
});

describe("soft navigation, LCP and CLS property builders", () => {
  it("builds pathname-only soft-navigation properties", () => {
    expect(
      buildSoftNavigationProps({
        trigger: "search_select",
        fromPath: "/search?q=bus",
        toPath: "/print-products/flyers?x=1",
        durationMs: 214.56,
      })
    ).toEqual({
      trigger: "search_select",
      from_path: "/search",
      to_path: "/print-products/flyers",
      duration_ms: 214.6,
    });
  });

  it("summarises LCP with element attribution", () => {
    expect(
      summarizeLcp({
        startTime: 1234.56,
        size: 42000,
        url: "https://gemprint.ca/images/products/business-cards-400.webp?v=2",
        elementTag: "IMG",
      })
    ).toEqual({
      value_ms: 1234.6,
      size: 42000,
      element_tag: "img",
      element_url: "/images/products/business-cards-400.webp",
    });
  });

  it("maps a browser LCP entry's element tag onto the summary", () => {
    const entry = lcpFromEntry({
      startTime: 1234.56,
      size: 42000,
      url: "https://gemprint.ca/images/products/business-cards-400.webp?v=2",
      element: { tagName: "IMG" },
    });
    expect(summarizeLcp(entry)).toEqual({
      value_ms: 1234.6,
      size: 42000,
      element_tag: "img",
      element_url: "/images/products/business-cards-400.webp",
    });
  });

  it("summarises CLS value, worst shift and target tag", () => {
    expect(
      summarizeCls({
        value: 0.04123,
        worstShiftValue: 0.04,
        targetTag: "DIV",
      })
    ).toEqual({
      value: 0.041,
      worst_shift_value: 0.04,
      target_tag: "div",
    });
    expect(summarizeCls({ value: 0 })).toEqual({ value: 0 });
  });
});
