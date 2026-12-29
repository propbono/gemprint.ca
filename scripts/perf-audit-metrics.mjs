// Extract per-run metrics captured by `scripts/perf-audit-prod.sh`.
//
// `chrome-devtools-axi eval` prints TOON (`result: "<escaped JSON>"`), not bare
// JSON, so the captured file has to be unwrapped before the payload can be
// read. When the payload is missing or malformed the CLI still prints an `n/a`
// row for summary.tsv but exits non-zero and warns on stderr, so the audit
// cannot silently record blank metrics.
//
// Usage: node scripts/perf-audit-metrics.mjs <metrics-file>

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const TOON_RESULT_PATTERN = /^result:[ \t]*("(?:[^"\\]|\\.)*")[ \t]*$/m;

/** Unwrap the TOON-encoded `eval` output and return its JSON payload text. */
export function parseEvalResultText(output) {
  const match = String(output ?? "").match(TOON_RESULT_PATTERN);
  if (!match) {
    throw new Error("no TOON `result:` payload in eval output");
  }
  const payload = JSON.parse(match[1]);
  if (typeof payload !== "string") {
    throw new Error("TOON `result:` payload is not a string");
  }
  return payload;
}

function toMetric(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Parse the captured eval output into the metric columns of summary.tsv. */
export function parseEvalMetrics(output) {
  let parsed = JSON.parse(parseEvalResultText(output));
  if (typeof parsed === "string") parsed = JSON.parse(parsed);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("eval payload is not a JSON object");
  }
  return {
    path: typeof parsed.path === "string" ? parsed.path : "",
    ttfb: toMetric(parsed.ttfb),
    fcp: toMetric(parsed.fcp),
    lcp: toMetric(parsed.lcp),
    requests: toMetric(parsed.requests),
    jsKb: toMetric(parsed.jsKB),
  };
}

export const METRIC_COLUMNS = ["ttfb", "fcp", "lcp", "requests", "jsKb"];

/** Space-separated summary.tsv metric columns (`n/a` when unavailable). */
export function formatMetricsRow(metrics) {
  return METRIC_COLUMNS.map((key) => {
    const value = metrics?.[key];
    return value === null || value === undefined ? "n/a" : String(value);
  }).join(" ");
}

export function main(argv = process.argv.slice(2)) {
  const file = argv[0];
  if (!file) {
    process.stderr.write(
      "perf-audit: usage: node scripts/perf-audit-metrics.mjs <metrics-file>\n"
    );
    return 2;
  }
  let metrics;
  try {
    metrics = parseEvalMetrics(readFileSync(file, "utf8"));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    process.stderr.write(
      `perf-audit: could not extract metrics from ${file}: ${reason}\n`
    );
    process.stdout.write(`${formatMetricsRow(null)}\n`);
    return 1;
  }
  process.stdout.write(`${formatMetricsRow(metrics)}\n`);
  return 0;
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invokedPath === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
