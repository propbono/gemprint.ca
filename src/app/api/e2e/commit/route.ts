/**
 * Public commit-SHA probe used by the staging E2E workflow to confirm that the
 * deployment serving `staging.gemprint.ca` matches the triggering commit
 * before any test runs. Vercel injects `VERCEL_GIT_COMMIT_SHA` into every
 * deployment at build time. The commit id is already public (it is the
 * repository's own commit hash), so this route exposes no secret.
 */
export const dynamic = "force-dynamic";

export function GET(): Response {
  const sha = process.env.VERCEL_GIT_COMMIT_SHA?.trim() || null;
  return Response.json({ sha });
}
