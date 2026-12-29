import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  capture: vi.fn(),
  init: vi.fn(),
}));

vi.mock("posthog-js", () => ({
  default: { capture: mocks.capture, init: mocks.init },
}));

import { getPostHog } from "./posthog-client";

describe("getPostHog (lazy, init-once client)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("resolves null without importing when the PostHog key is unset", async () => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "");
    await expect(getPostHog()).resolves.toBeNull();
    expect(mocks.init).not.toHaveBeenCalled();
  });

  it("loads, initialises once and reuses the same client across calls", async () => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "phc_test");

    const [first, second] = await Promise.all([getPostHog(), getPostHog()]);
    const third = await getPostHog();

    expect(first).not.toBeNull();
    expect(second).toBe(first);
    expect(third).toBe(first);
    expect(mocks.init).toHaveBeenCalledTimes(1);
    expect(mocks.init).toHaveBeenCalledWith(
      "phc_test",
      expect.objectContaining({
        api_host: "/ingest",
        ui_host: "https://us.posthog.com",
        capture_pageview: false,
        capture_pageleave: true,
        save_campaign_params: false,
        disable_surveys: true,
        capture_dead_clicks: false,
        capture_heatmaps: false,
      })
    );
  });
});
