import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { captureEvent } = vi.hoisted(() => ({ captureEvent: vi.fn() }));

vi.mock("./capture", () => ({ captureEvent }));

class FakePerformanceObserver {
  static instances: FakePerformanceObserver[] = [];
  observed: PerformanceObserverInit[] = [];
  disconnected = false;
  private callback: (list: { getEntries: () => unknown[] }) => void;

  constructor(callback: (list: { getEntries: () => unknown[] }) => void) {
    this.callback = callback;
    FakePerformanceObserver.instances.push(this);
  }

  observe(options: PerformanceObserverInit) {
    this.observed.push(options);
  }

  disconnect() {
    this.disconnected = true;
  }

  emit(entries: unknown[]) {
    this.callback({ getEntries: () => entries });
  }
}

function observerFor(type: string): FakePerformanceObserver {
  const found = FakePerformanceObserver.instances.find((observer) =>
    observer.observed.some((init) => init.type === type)
  );
  if (!found) throw new Error(`no observer registered for ${type}`);
  return found;
}

beforeEach(() => {
  vi.resetModules();
  captureEvent.mockReset();
  FakePerformanceObserver.instances = [];
  vi.stubGlobal("PerformanceObserver", FakePerformanceObserver);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("perf RUM client wiring", () => {
  it("is a silent no-op when PerformanceObserver is unavailable", async () => {
    vi.stubGlobal("PerformanceObserver", undefined);
    const mod = await import("./perf-rum-client");
    expect(() => mod.startPerfRum()).not.toThrow();
    expect(captureEvent).not.toHaveBeenCalled();
  });

  it("falls back to longtask when long-animation-frame is unsupported", async () => {
    class NoLoafObserver extends FakePerformanceObserver {
      observe(options: PerformanceObserverInit) {
        if (options.type === "long-animation-frame") {
          throw new TypeError("unsupported entry type");
        }
        super.observe(options);
      }
    }
    vi.stubGlobal("PerformanceObserver", NoLoafObserver);
    const mod = await import("./perf-rum-client");
    mod.startPerfRum();
    const longtask = FakePerformanceObserver.instances.find((observer) =>
      observer.observed.some((init) => init.entryTypes?.includes("longtask"))
    );
    expect(longtask).toBeDefined();
    longtask?.emit([{ startTime: 500, duration: 85 }]);
    expect(captureEvent).toHaveBeenCalledWith("perf_loaf", {
      duration_ms: 85,
    });
    mod.stopPerfRum();
  });

  it("reports LoAF, correlated INP candidates, LCP/CLS and soft navigations", async () => {
    const mod = await import("./perf-rum-client");
    mod.startPerfRum();

    const loaf = observerFor("long-animation-frame");
    const event = observerFor("event");
    const lcp = observerFor("largest-contentful-paint");
    const cls = observerFor("layout-shift");
    expect(loaf.observed[0]).toMatchObject({
      type: "long-animation-frame",
      buffered: true,
    });
    expect(event.observed[0]).toMatchObject({
      type: "event",
      buffered: true,
      durationThreshold: 40,
    });

    loaf.emit([
      {
        startTime: 1980,
        duration: 150,
        blockingDuration: 90,
        renderStart: 2020,
        styleAndLayoutStart: 2080,
        scripts: [
          {
            sourceURL: "https://gemprint.ca/_next/static/chunks/small.js",
            duration: 10,
          },
          {
            sourceURL:
              "https://gemprint.ca/_next/static/chunks/app.js?v=1#frag",
            duration: 70,
            invokerType: "event-listener",
          },
        ],
      },
    ]);
    expect(captureEvent).toHaveBeenCalledWith("perf_loaf", {
      duration_ms: 150,
      blocking_ms: 90,
      render_start_ms: 40,
      style_layout_ms: 50,
      script_ms: 80,
      script_url: "/_next/static/chunks/app.js",
      invoker: "event-listener",
    });

    event.emit([
      {
        name: "pointerdown",
        startTime: 2000,
        duration: 120,
        processingStart: 2030,
        processingEnd: 2080,
        interactionId: 7,
      },
    ]);
    expect(captureEvent).toHaveBeenCalledWith("perf_interaction", {
      interaction_type: "pointerdown",
      duration_ms: 120,
      input_delay_ms: 30,
      processing_ms: 50,
      presentation_delay_ms: 40,
      script_url: "/_next/static/chunks/app.js",
      render_start_ms: 40,
      style_layout_ms: 50,
    });

    lcp.emit([
      {
        startTime: 1234.56,
        size: 42000,
        url: "https://gemprint.ca/images/hero.webp?v=2",
        element: { tagName: "IMG" },
      },
    ]);
    cls.emit([
      {
        value: 0.05,
        hadRecentInput: false,
        sources: [{ node: document.createElement("div") }],
      },
      { value: 0.4, hadRecentInput: true },
    ]);
    window.dispatchEvent(new Event("pagehide"));
    expect(captureEvent).toHaveBeenCalledWith("perf_lcp", {
      value_ms: 1234.6,
      size: 42000,
      element_tag: "img",
      element_url: "/images/hero.webp",
    });
    expect(captureEvent).toHaveBeenCalledWith("perf_cls", {
      value: 0.05,
      worst_shift_value: 0.05,
      target_tag: "div",
    });

    vi.spyOn(performance, "now")
      .mockReturnValueOnce(4000)
      .mockReturnValueOnce(5200);
    const navTiming = await import("./navigation-timing");
    navTiming.markSoftNavigationStart("search_select");
    mod.reportSoftNavigation("/print-products/flyers?x=1");
    expect(captureEvent).toHaveBeenLastCalledWith("perf_soft_navigation", {
      trigger: "search_select",
      from_path: "/",
      to_path: "/print-products/flyers",
      duration_ms: 1200,
    });

    mod.stopPerfRum();
  });

  it("caps LoAF reports per page and disconnects observers on stop", async () => {
    const mod = await import("./perf-rum-client");
    mod.startPerfRum();
    const loaf = observerFor("long-animation-frame");
    for (let i = 0; i < 25; i += 1) {
      loaf.emit([{ startTime: i * 1000, duration: 60 }]);
    }
    const loafCalls = captureEvent.mock.calls.filter(
      ([eventName]) => eventName === "perf_loaf"
    );
    expect(loafCalls).toHaveLength(20);

    mod.stopPerfRum();
    expect(
      FakePerformanceObserver.instances.every(
        (observer) => observer.disconnected
      )
    ).toBe(true);
  });
});
