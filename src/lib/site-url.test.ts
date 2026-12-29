// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  isPreviewSandboxDeployment,
  previewDeploymentOrigins,
  resolvePayloadOrigins,
  resolvePublicSiteUrl,
} from "./site-url";

const FEATURE_BRANCH_URL =
  "https://gemprint-ca-git-fm-preview-origin-gmozers-projects.vercel.app";
const FEATURE_DEPLOY_URL =
  "https://gemprint-abc123-gmozers-projects.vercel.app";

const PRODUCTION_ENV = {
  VERCEL_ENV: "production",
  VERCEL_URL: "gemprint-prod.vercel.app",
  VERCEL_BRANCH_URL: "gemprint-ca-git-main-gmozers-projects.vercel.app",
  PAYLOAD_SERVER_URL: "https://gemprint.ca",
  NEXT_PUBLIC_BASE_URL: "https://gemprint.ca",
  ORDER_EMAILS_ENABLED: "true",
  WAVE_INVOICING_ENABLED: "true",
};

// `develop` is also a Vercel Preview deployment, but it is staging, not a
// disposable PR sandbox: it keeps its branch-scoped env values.
const DEVELOP_PREVIEW_ENV = {
  VERCEL_ENV: "preview",
  VERCEL_GIT_COMMIT_REF: "develop",
  VERCEL_URL: "gemprint-stage-abc.vercel.app",
  VERCEL_BRANCH_URL: "gemprint-ca-git-develop-gmozers-projects.vercel.app",
  PAYLOAD_SERVER_URL: "https://staging.gemprint.ca",
  NEXT_PUBLIC_BASE_URL: "https://staging.gemprint.ca",
  ORDER_EMAILS_ENABLED: "false",
  WAVE_INVOICING_ENABLED: "false",
};

const FEATURE_PREVIEW_ENV = {
  VERCEL_ENV: "preview",
  VERCEL_GIT_COMMIT_REF: "fm/preview-origin",
  VERCEL_URL: "gemprint-abc123-gmozers-projects.vercel.app",
  VERCEL_BRANCH_URL:
    "gemprint-ca-git-fm-preview-origin-gmozers-projects.vercel.app",
  // Shared Preview values inherited from production-like config.
  PAYLOAD_SERVER_URL: "https://gemprint.ca",
  NEXT_PUBLIC_BASE_URL: "https://gemprint.ca",
  ORDER_EMAILS_ENABLED: "true",
  WAVE_INVOICING_ENABLED: "true",
};

describe("isPreviewSandboxDeployment", () => {
  it("is true only for non-develop Vercel Preview deployments", () => {
    expect(isPreviewSandboxDeployment(FEATURE_PREVIEW_ENV)).toBe(true);
    expect(isPreviewSandboxDeployment(PRODUCTION_ENV)).toBe(false);
    expect(isPreviewSandboxDeployment(DEVELOP_PREVIEW_ENV)).toBe(false);
    expect(isPreviewSandboxDeployment({})).toBe(false);
  });

  it("treats a preview without a branch ref as a sandbox", () => {
    expect(isPreviewSandboxDeployment({ VERCEL_ENV: "preview" })).toBe(true);
  });
});

describe("previewDeploymentOrigins", () => {
  it("returns branch alias then deployment URL for a feature preview", () => {
    expect(previewDeploymentOrigins(FEATURE_PREVIEW_ENV)).toEqual([
      FEATURE_BRANCH_URL,
      FEATURE_DEPLOY_URL,
    ]);
  });

  it("normalizes bare hosts, preserves schemes, and dedupes", () => {
    expect(
      previewDeploymentOrigins({
        VERCEL_ENV: "preview",
        VERCEL_GIT_COMMIT_REF: "feature",
        VERCEL_BRANCH_URL: "preview-alias.vercel.app",
        VERCEL_URL: "https://preview-alias.vercel.app/",
      })
    ).toEqual(["https://preview-alias.vercel.app"]);
    expect(
      previewDeploymentOrigins({
        VERCEL_ENV: "preview",
        VERCEL_GIT_COMMIT_REF: "feature",
        VERCEL_URL: "deploy.vercel.app",
      })
    ).toEqual(["https://deploy.vercel.app"]);
  });

  it("is empty for production, staging and local dev", () => {
    expect(previewDeploymentOrigins(PRODUCTION_ENV)).toEqual([]);
    expect(previewDeploymentOrigins(DEVELOP_PREVIEW_ENV)).toEqual([]);
    expect(previewDeploymentOrigins({})).toEqual([]);
  });
});

describe("resolvePublicSiteUrl", () => {
  it("keeps production on PAYLOAD_SERVER_URL", () => {
    expect(resolvePublicSiteUrl(PRODUCTION_ENV)).toBe("https://gemprint.ca");
  });

  it("keeps develop preview on its branch-scoped staging URL", () => {
    expect(resolvePublicSiteUrl(DEVELOP_PREVIEW_ENV)).toBe(
      "https://staging.gemprint.ca"
    );
  });

  it("uses the preview deployment origin on a feature preview", () => {
    expect(resolvePublicSiteUrl(FEATURE_PREVIEW_ENV)).toBe(FEATURE_BRANCH_URL);
    expect(
      resolvePublicSiteUrl({
        ...FEATURE_PREVIEW_ENV,
        VERCEL_BRANCH_URL: "",
      })
    ).toBe(FEATURE_DEPLOY_URL);
  });

  it("keeps the local fallback behavior", () => {
    expect(resolvePublicSiteUrl({})).toBe("http://localhost:3000");
    expect(
      resolvePublicSiteUrl({
        PAYLOAD_SERVER_URL: "https://gemprint.ca/",
        NEXT_PUBLIC_BASE_URL: "https://other.example",
      })
    ).toBe("https://gemprint.ca");
    expect(
      resolvePublicSiteUrl({ NEXT_PUBLIC_BASE_URL: "https://other.example/" })
    ).toBe("https://other.example");
  });
});

describe("resolvePayloadOrigins", () => {
  it("admits only the configured origin in production", () => {
    expect(resolvePayloadOrigins(PRODUCTION_ENV)).toEqual({
      serverURL: "https://gemprint.ca",
      cors: ["https://gemprint.ca"],
      csrf: ["https://gemprint.ca"],
    });
  });

  it("keeps develop preview on staging.gemprint.ca", () => {
    expect(resolvePayloadOrigins(DEVELOP_PREVIEW_ENV)).toEqual({
      serverURL: "https://staging.gemprint.ca",
      cors: ["https://staging.gemprint.ca"],
      csrf: ["https://staging.gemprint.ca"],
    });
  });

  it("resolves feature previews to their own origins for serverURL/cors/csrf", () => {
    expect(resolvePayloadOrigins(FEATURE_PREVIEW_ENV)).toEqual({
      serverURL: FEATURE_BRANCH_URL,
      cors: [FEATURE_BRANCH_URL, FEATURE_DEPLOY_URL],
      csrf: [FEATURE_BRANCH_URL, FEATURE_DEPLOY_URL],
    });
    expect(
      resolvePayloadOrigins({
        ...FEATURE_PREVIEW_ENV,
        VERCEL_BRANCH_URL: "",
      })
    ).toEqual({
      serverURL: FEATURE_DEPLOY_URL,
      cors: [FEATURE_DEPLOY_URL],
      csrf: [FEATURE_DEPLOY_URL],
    });
  });

  it("keeps local dev on localhost", () => {
    expect(resolvePayloadOrigins({})).toEqual({
      serverURL: "http://localhost:3000",
      cors: ["http://localhost:3000"],
      csrf: ["http://localhost:3000"],
    });
  });
});
