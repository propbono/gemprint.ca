import { devices } from "@playwright/test";
import { resolveBaseUrl } from "./env";

export const stagingUse = {
  baseURL: resolveBaseUrl(),
  // Fail fast on a missing/broken selector instead of eating the whole
  // per-test timeout: actions and navigations get bounded budgets, and
  // individual assertions carry their own explicit timeouts where a real
  // async step (price quote, artwork upload, payment redirect) legitimately
  // needs longer.
  actionTimeout: 15_000,
  navigationTimeout: 30_000,
  trace: "retain-on-failure",
  screenshot: "only-on-failure",
  video: "retain-on-failure",
} as const;

export const stagingDevice = devices["Desktop Chrome"];

export function adminContextOptions() {
  const {
    actionTimeout: _actionTimeout,
    navigationTimeout: _navigationTimeout,
    trace: _trace,
    screenshot: _screenshot,
    video: _video,
    ...options
  } = stagingUse;
  return { ...stagingDevice, ...options };
}
