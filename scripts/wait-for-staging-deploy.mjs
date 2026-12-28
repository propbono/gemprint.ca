// Waits (bounded) until the staging deployment serving E2E_BASE_URL reports the
// commit under test, so the E2E suite never silently tests a stale deployment.
//
// Freshness is detected through the public `/api/e2e/commit` probe, which
// returns the Vercel-injected `VERCEL_GIT_COMMIT_SHA` of the deployment. The
// script polls until that SHA equals EXPECTED_COMMIT_SHA (for the develop ->
// main promotion PR that is the PR head SHA, which is what deploys staging) or
// the attempt budget is exhausted.
//
// Environment:
//   E2E_BASE_URL            staging URL (default https://staging.gemprint.ca)
//   E2E_STAGING_BYPASS      Vercel Deployment Protection automation bypass token
//   EXPECTED_COMMIT_SHA     the commit that must be live
//   E2E_DEPLOY_WAIT_ATTEMPTS  max poll attempts (default 60)
//   E2E_DEPLOY_WAIT_DELAY_MS  delay between attempts (default 10000)

const STAGING_HOST = "staging.gemprint.ca";
const BASE_URL = (process.env.E2E_BASE_URL ?? `https://${STAGING_HOST}`)
  .trim()
  .replace(/\/+$/, "");
const BYPASS = (process.env.E2E_STAGING_BYPASS ?? "").trim();
const EXPECTED = (process.env.EXPECTED_COMMIT_SHA ?? "").trim();
const MAX_ATTEMPTS = Number(process.env.E2E_DEPLOY_WAIT_ATTEMPTS ?? 60);
const DELAY_MS = Number(process.env.E2E_DEPLOY_WAIT_DELAY_MS ?? 10000);

const writeOut = (text) => process.stdout.write(`${text}\n`);
const writeErr = (text) => process.stderr.write(`${text}\n`);

if (!EXPECTED) {
  writeErr("EXPECTED_COMMIT_SHA is not set");
  process.exit(1);
}

let baseHost;
try {
  baseHost = new URL(BASE_URL).hostname.toLowerCase();
} catch {
  writeErr(
    `E2E_BASE_URL is not a valid URL (${BASE_URL}). This probe is staging-only.`
  );
  process.exit(1);
}
if (baseHost !== STAGING_HOST) {
  writeErr(
    `Refusing to probe host "${baseHost}". This probe is staging-only and must only target ${STAGING_HOST} (never production gemprint.ca).`
  );
  process.exit(1);
}

async function readCommitSha() {
  const headers = { accept: "application/json" };
  if (BYPASS) headers["x-vercel-protection-bypass"] = BYPASS;
  const response = await fetch(`${BASE_URL}/api/e2e/commit`, { headers });
  if (!response.ok) return null;
  const body = await response.json();
  return typeof body?.sha === "string" ? body.sha : null;
}

async function main() {
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    const served = await readCommitSha().catch(() => null);
    if (served === EXPECTED) {
      writeOut(`Staging serves commit ${EXPECTED} (attempt ${attempt}).`);
      return;
    }
    writeOut(
      `Attempt ${attempt}/${MAX_ATTEMPTS}: staging serves ${served ?? "unknown"} — waiting for ${EXPECTED}.`
    );
    await new Promise((resolve) => setTimeout(resolve, DELAY_MS));
  }
  writeErr(`Timed out waiting for staging to serve commit ${EXPECTED}.`);
  process.exit(1);
}

main();
