// CI performance budget check.
//
// Measures the gzipped initial client JavaScript referenced by the built
// storefront pages (`.next/server/app/**/*.html` script tags) and fails when
// the largest route exceeds the enforced budget. The runbook budgets for lab
// LCP / TTFB / hydration long tasks are recorded here for the post-promotion
// audit (`scripts/perf-audit-prod.sh` + README "Performance budgets, RUM &
// re-audit").
//
// Usage: npm run build && npm run perf:budget
// Override the budget: PERF_JS_BUDGET_KB=300 npm run perf:budget -- --budget-kb=300
// (also accepts `--budget-kb 300`)

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

/**
 * Enforced initial-client-JS budget (gzip KB, 1 KB = 1024 bytes).
 *
 * Measured by this script against the built prerendered HTML (`npm run build`
 * then `npm run perf:budget`, summing the gzipped `/_next/static/**.js`
 * scripts tagged in each route's HTML): 241–261 KB gz across the routes, worst
 * ~261 KB gz (`/contact-us`). The enforced ceiling is the measured worst plus
 * ~5% headroom so the current bundle passes and a regression fails CI. The
 * 200 KB gz stretch goal (issue #160) stays a documented target, not the gate.
 */
export const DEFAULT_JS_BUDGET_KB = 275;

/** Documented budgets enforced by the post-promotion production audit. */
export const AUDIT_BUDGETS = {
  stretchJsGzipKb: 200,
  mobileLcpMs: 2000,
  ttfbMs: 500,
  hydrationLongTaskMs: 80,
  hydrationLongTasksOverBudget: 0,
};

const SCRIPT_SRC_PATTERN = /<script[^>]*\bsrc="([^"]+\.js(?:\?[^"]*)?)"/g;

/** Extract unique local `/_next/static/...` script paths from built HTML. */
export function extractScriptPaths(html) {
  const found = new Set();
  for (const match of html.matchAll(SCRIPT_SRC_PATTERN)) {
    const src = match[1];
    if (!src.startsWith("/_next/static/")) continue;
    found.add(src.split("?")[0]);
  }
  return [...found].sort();
}

/** Map a `/_next/static/...` URL path to its built file path. */
export function builtAssetPath(nextDir, urlPath) {
  return path.join(nextDir, urlPath.replace(/^\/_next\//, ""));
}

/** Collect every prerendered HTML file under `.next/server/app`. */
export function findBuiltHtmlFiles(appDir) {
  const results = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(".html")) results.push(full);
    }
  };
  if (!existsSync(appDir)) return results;
  try {
    if (!statSync(appDir).isDirectory()) return results;
  } catch {
    return results;
  }
  walk(appDir);
  return results.sort();
}

/** Evaluate a measured byte total against the budget (in gzip KB). */
export function evaluateBudget(measuredBytes, budgetKb = DEFAULT_JS_BUDGET_KB) {
  const measuredKbRaw = measuredBytes / 1024;
  return {
    ok: measuredKbRaw <= budgetKb,
    measuredKb: Math.round(measuredKbRaw * 10) / 10,
    budgetKb,
    headroomKb: Math.round((budgetKb - measuredKbRaw) * 10) / 10,
  };
}

/**
 * Measure the initial client JS gzip size for each built HTML page.
 * Returns the per-route results and the worst (largest) route.
 */
export function measureInitialJs({
  nextDir,
  appDir = path.join(nextDir, "server", "app"),
  budgetKb = DEFAULT_JS_BUDGET_KB,
  readFile = readFileSync,
}) {
  const gzipCache = new Map();
  const gzipSize = (assetPath) => {
    if (!gzipCache.has(assetPath)) {
      gzipCache.set(assetPath, gzipSync(readFile(assetPath)).length);
    }
    return gzipCache.get(assetPath);
  };

  const routes = [];
  for (const htmlFile of findBuiltHtmlFiles(appDir)) {
    const html = readFile(htmlFile, "utf8").toString();
    const scripts = extractScriptPaths(html);
    let bytes = 0;
    let missing = false;
    for (const src of scripts) {
      const assetPath = builtAssetPath(nextDir, src);
      try {
        bytes += gzipSize(assetPath);
      } catch {
        missing = true;
      }
    }
    const route =
      path
        .relative(appDir, htmlFile)
        .replace(/\.html$/, "")
        .replace(/(^|\/)index$/, "") || "/";
    routes.push({
      route: route.startsWith("/") ? route : `/${route}`,
      scriptCount: scripts.length,
      bytes,
      missing,
    });
  }

  const missingRoutes = routes
    .filter((route) => route.missing)
    .map((route) => route.route);
  const emptyRoutes = routes
    .filter((route) => route.scriptCount === 0)
    .map((route) => route.route);
  const worst = routes.reduce(
    (current, route) =>
      !current || route.bytes > current.bytes ? route : current,
    null
  );
  const evaluation = evaluateBudget(worst?.bytes ?? 0, budgetKb);
  if (missingRoutes.length > 0 || emptyRoutes.length > 0) evaluation.ok = false;
  return { routes, worst, missingRoutes, emptyRoutes, evaluation };
}

export function formatReport(result) {
  const lines = [
    `Performance budget — initial client JS (gzip, budget ${result.evaluation.budgetKb} KB):`,
  ];
  const sorted = [...result.routes]
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, 5);
  for (const route of sorted) {
    const missingLabel = route.missing ? " [missing assets]" : "";
    lines.push(
      `  ${route.route.padEnd(36)} ${(route.bytes / 1024).toFixed(1).padStart(7)} KB gz (${route.scriptCount} scripts)${missingLabel}`
    );
  }
  const status = result.evaluation.ok
    ? "within budget"
    : result.missingRoutes?.length
      ? "MISSING ASSETS"
      : result.emptyRoutes?.length
        ? "NO INITIAL JS FOUND"
        : "OVER BUDGET";
  lines.push(
    `  worst: ${result.worst?.route ?? "n/a"} — ${result.evaluation.measuredKb} KB gz / ${result.evaluation.budgetKb} KB gz (${status})`
  );
  if (result.missingRoutes?.length) {
    lines.push(
      `  missing built assets referenced by: ${result.missingRoutes.join(", ")}`
    );
  }
  if (result.emptyRoutes?.length) {
    lines.push(
      `  no /_next/static/**.js scripts found in built HTML for: ${result.emptyRoutes.join(", ")}`
    );
  }
  lines.push(
    `  stretch goal (not enforced): <= ${AUDIT_BUDGETS.stretchJsGzipKb} KB gz; post-promotion audit budgets: mobile LCP < ${AUDIT_BUDGETS.mobileLcpMs} ms, TTFB < ${AUDIT_BUDGETS.ttfbMs} ms, ${AUDIT_BUDGETS.hydrationLongTasksOverBudget} long tasks > ${AUDIT_BUDGETS.hydrationLongTaskMs} ms during hydration.`
  );
  return lines.join("\n");
}

export function parseBudgetKb(argv = [], env = process.env) {
  let raw;
  let flagSeen = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--budget-kb") {
      raw = argv[i + 1];
      flagSeen = true;
      break;
    }
    if (arg.startsWith("--budget-kb=")) {
      raw = arg.slice("--budget-kb=".length);
      flagSeen = true;
      break;
    }
  }
  if (!flagSeen) {
    raw = env.PERF_JS_BUDGET_KB ?? DEFAULT_JS_BUDGET_KB;
  }
  return Number(raw);
}

export function main(argv = process.argv.slice(2), env = process.env) {
  const repoRoot = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    ".."
  );
  const nextDir = path.join(repoRoot, ".next");
  const budgetKb = parseBudgetKb(argv, env);
  if (!Number.isFinite(budgetKb) || budgetKb <= 0) {
    process.stderr.write(
      "perf:budget: invalid budget (must be a positive KB number)\n"
    );
    return 1;
  }
  try {
    statSync(nextDir);
  } catch {
    process.stderr.write(
      "perf:budget: no .next build found — run `npm run build` first\n"
    );
    return 1;
  }
  const result = measureInitialJs({ nextDir, budgetKb });
  if (!result.worst) {
    process.stderr.write(
      "perf:budget: no built HTML routes found under .next/server/app\n"
    );
    return 1;
  }
  process.stdout.write(`${formatReport(result)}\n`);
  return result.evaluation.ok ? 0 : 1;
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invokedPath === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
