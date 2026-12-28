import { devices } from "@playwright/test";
import { resolveBaseUrl } from "./env";

export const stagingUse = {
  baseURL: resolveBaseUrl(),
  trace: "retain-on-failure",
  screenshot: "only-on-failure",
  video: "retain-on-failure",
} as const;

export const stagingDevice = devices["Desktop Chrome"];

export function adminContextOptions() {
  const {
    trace: _trace,
    screenshot: _screenshot,
    video: _video,
    ...options
  } = stagingUse;
  return { ...stagingDevice, ...options };
}
