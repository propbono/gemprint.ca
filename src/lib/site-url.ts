/**
 * Environment-driven site origin resolution and preview-sandbox detection.
 *
 * Production and local development use `PAYLOAD_SERVER_URL` (then
 * `NEXT_PUBLIC_BASE_URL`, then localhost). Staging is a Vercel **Preview**
 * deployment of the `develop` branch and keeps its branch-scoped
 * `https://staging.gemprint.ca` values. Every other Vercel Preview deployment
 * (a PR/feature branch) is a disposable sandbox with its own deployment
 * origin: it must never fall back to the production origin inherited from the
 * shared Preview env, otherwise Payload's CSRF allowlist rejects admin writes
 * and absolute links point at production.
 */
export type SiteEnv = Record<string, string | undefined>;

const LOCAL_SITE_URL = "http://localhost:3000";
const STAGING_BRANCH = "develop";

/**
 * True only for a Vercel Preview deployment of a branch other than `develop`.
 * Staging (`develop`) is a preview too, so it is explicitly excluded and keeps
 * its branch-scoped staging env. Production and local dev are never sandboxes.
 */
export function isPreviewSandboxDeployment(
  env: SiteEnv = process.env
): boolean {
  const vercelEnv = (env.VERCEL_ENV ?? "").trim().toLowerCase();
  if (vercelEnv !== "preview") return false;
  return (env.VERCEL_GIT_COMMIT_REF ?? "").trim() !== STAGING_BRANCH;
}

function normalizeOrigin(value: string | undefined): string {
  const raw = (value ?? "").trim().replace(/\/+$/, "");
  if (!raw) return "";
  return /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
}

/**
 * Origins that serve a non-develop Vercel Preview deployment, most canonical
 * first: the branch alias (`VERCEL_BRANCH_URL`) then the deployment URL
 * (`VERCEL_URL`). Empty outside a non-develop preview deployment.
 */
export function previewDeploymentOrigins(env: SiteEnv = process.env): string[] {
  if (!isPreviewSandboxDeployment(env)) return [];
  const origins = [
    normalizeOrigin(env.VERCEL_BRANCH_URL),
    normalizeOrigin(env.VERCEL_URL),
  ].filter((origin) => origin.length > 0);
  return [...new Set(origins)];
}

/**
 * The public site origin used for absolute links in customer emails and
 * password-reset pages.
 *
 * On a non-develop preview deployment this is the preview's own origin so
 * links stay inside the sandbox instead of pointing at production.
 * Everywhere else `PAYLOAD_SERVER_URL` is the documented absolute app URL (and
 * already drives Payload's own emails); `NEXT_PUBLIC_BASE_URL` is the
 * canonical/OG fallback. The trailing slash is stripped so URLs never contain
 * a double slash.
 */
export function resolvePublicSiteUrl(env: SiteEnv = process.env): string {
  const previewOrigin = previewDeploymentOrigins(env)[0];
  if (previewOrigin) return previewOrigin;
  const raw =
    (env.PAYLOAD_SERVER_URL ?? "").trim() ||
    (env.NEXT_PUBLIC_BASE_URL ?? "").trim() ||
    LOCAL_SITE_URL;
  return raw.replace(/\/+$/, "");
}

export type PayloadOriginConfig = {
  serverURL: string;
  cors: string[];
  csrf: string[];
};

/**
 * Payload's `serverURL` plus the exact origins allowed by its `cors`/`csrf`
 * checks. A non-develop preview deployment admits every origin it is served on
 * (branch alias + deployment URL, since Vercel serves both on the same
 * deployment); production, staging (`develop`) and local dev keep the single
 * configured server URL.
 */
export function resolvePayloadOrigins(
  env: SiteEnv = process.env
): PayloadOriginConfig {
  const previewOrigins = previewDeploymentOrigins(env);
  if (previewOrigins.length > 0) {
    return {
      serverURL: previewOrigins[0],
      cors: [...previewOrigins],
      csrf: [...previewOrigins],
    };
  }
  const serverURL =
    (env.PAYLOAD_SERVER_URL ?? "").trim().replace(/\/+$/, "") || LOCAL_SITE_URL;
  return { serverURL, cors: [serverURL], csrf: [serverURL] };
}
