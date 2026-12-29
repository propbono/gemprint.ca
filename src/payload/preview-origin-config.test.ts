// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

const FEATURE_BRANCH_URL =
  "https://gemprint-ca-git-fm-preview-origin-gmozers-projects.vercel.app";
const FEATURE_DEPLOY_URL =
  "https://gemprint-abc123-gmozers-projects.vercel.app";

const STUBBED_KEYS = [
  "PAYLOAD_SERVER_URL",
  "NEXT_PUBLIC_BASE_URL",
  "VERCEL_ENV",
  "VERCEL_GIT_COMMIT_REF",
  "VERCEL_BRANCH_URL",
  "VERCEL_URL",
] as const;

async function loadPayloadConfig(env: Record<string, string | undefined>) {
  vi.resetModules();
  for (const key of STUBBED_KEYS) {
    vi.stubEnv(key, env[key] ?? "");
  }
  const mod = await import("../../payload.config");
  return mod.default;
}

describe("Payload preview deployment origins", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("uses the preview origins for a non-develop preview deployment", async () => {
    const config = await loadPayloadConfig({
      PAYLOAD_SERVER_URL: "https://gemprint.ca",
      NEXT_PUBLIC_BASE_URL: "https://gemprint.ca",
      VERCEL_ENV: "preview",
      VERCEL_GIT_COMMIT_REF: "fm/preview-origin",
      VERCEL_BRANCH_URL:
        "gemprint-ca-git-fm-preview-origin-gmozers-projects.vercel.app",
      VERCEL_URL: "gemprint-abc123-gmozers-projects.vercel.app",
    });

    expect(config.serverURL).toBe(FEATURE_BRANCH_URL);
    expect(config.cors).toEqual([FEATURE_BRANCH_URL, FEATURE_DEPLOY_URL]);
    // Payload's sanitize step appends `serverURL` to `csrf`; compare the set.
    expect(new Set(config.csrf)).toEqual(
      new Set([FEATURE_BRANCH_URL, FEATURE_DEPLOY_URL])
    );
  }, 30_000);

  it("keeps develop preview on staging.gemprint.ca", async () => {
    const config = await loadPayloadConfig({
      PAYLOAD_SERVER_URL: "https://staging.gemprint.ca",
      NEXT_PUBLIC_BASE_URL: "https://staging.gemprint.ca",
      VERCEL_ENV: "preview",
      VERCEL_GIT_COMMIT_REF: "develop",
      VERCEL_BRANCH_URL: "gemprint-ca-git-develop-gmozers-projects.vercel.app",
      VERCEL_URL: "gemprint-stage-abc.vercel.app",
    });

    expect(config.serverURL).toBe("https://staging.gemprint.ca");
    expect(config.cors).toEqual(["https://staging.gemprint.ca"]);
    expect(new Set(config.csrf)).toEqual(
      new Set(["https://staging.gemprint.ca"])
    );
  }, 30_000);

  it("keeps production on gemprint.ca", async () => {
    const config = await loadPayloadConfig({
      PAYLOAD_SERVER_URL: "https://gemprint.ca",
      NEXT_PUBLIC_BASE_URL: "https://gemprint.ca",
      VERCEL_ENV: "production",
      VERCEL_BRANCH_URL: "gemprint-ca-git-main-gmozers-projects.vercel.app",
      VERCEL_URL: "gemprint-prod.vercel.app",
    });

    expect(config.serverURL).toBe("https://gemprint.ca");
    expect(config.cors).toEqual(["https://gemprint.ca"]);
    expect(new Set(config.csrf)).toEqual(new Set(["https://gemprint.ca"]));
  }, 30_000);
});
