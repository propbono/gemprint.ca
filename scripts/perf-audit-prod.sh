#!/bin/bash
# Repeatable post-promotion production web-performance audit (issue #160).
#
# Runs the 2026-12-29 audit's 5 pages x 2 viewports matrix with 3 cold-cache
# passes each, using an isolated Chrome profile per run and chrome-devtools-axi
# performance traces. Run this AFTER the fixes are promoted to production.
#
# Usage:
#   bash scripts/perf-audit-prod.sh [output-dir] [base-url]
# Defaults: output /tmp/gemprint-webperf-round4, base https://gemprint.ca
#
# Per run it writes:
#   <out>/<pass>-<page>-<viewport>-trace.json.gz   Chrome trace (perf trace)
#   <out>/<pass>-<page>-<viewport>-report.txt      chrome-devtools-axi perf report
#   <out>/<pass>-<page>-<viewport>-console.txt     console output (warnings/errors)
#   <out>/<pass>-<page>-<viewport>-metrics.txt     raw `chrome-devtools-axi eval` output
#                                                  (TOON; parsed by scripts/perf-audit-metrics.mjs)
#   <out>/summary.tsv                              one row per run (median in README)
#
# Method (matches the round-2 report):
# - 5 pages: /, /print-products, /print-products/business-cards,
#   /print-products/business-cards/business-cards-16pt-aq,
#   /search?q=business%20cards
# - 2 viewports: desktop 1440x900x1 CPU 1x; mobile 390x844x3 touch CPU 4x on
#   Fast 4G
# - 3 passes per page x viewport (cold profile per run, ~8 s settle)
# - 0 console errors; report the 3-run median + range for LCP/TTFB/JS/long tasks
set -u

OUT="${1:-/tmp/gemprint-webperf-round4}"
BASE="${2:-https://gemprint.ca}"
PASSES="${PERF_AUDIT_PASSES:-3}"
SETTLE_SECONDS="${PERF_AUDIT_SETTLE_SECONDS:-8}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
metrics_failures=0

pages=(
  "home|${BASE}/"
  "print-products|${BASE}/print-products"
  "category|${BASE}/print-products/business-cards"
  "product|${BASE}/print-products/business-cards/business-cards-16pt-aq"
  "search|${BASE}/search?q=business%20cards"
)

mkdir -p "$OUT/profiles"
printf 'pass\tpage\tviewport\tttfb_ms\tfcp_ms\tlcp_ms\trequests\tjs_kb\tconsole\n' > "$OUT/summary.tsv"

for entry in "${pages[@]}"; do
  name="${entry%%|*}"
  url="${entry#*|}"
  for vp in desktop mobile; do
    for pass in $(seq 1 "$PASSES"); do
      prefix="$OUT/p${pass}-${name}-${vp}"
      session="wp4-${pass}-${name}-${vp}"
      dir="$OUT/profiles/$session"
      rm -rf "$dir"
      mkdir -p "$dir"
      export CHROME_DEVTOOLS_AXI_SESSION="$session"
      export CHROME_DEVTOOLS_AXI_USER_DATA_DIR="$dir"
      chrome-devtools-axi start >/dev/null 2>&1
      chrome-devtools-axi open "about:blank" >/dev/null 2>&1
      if [ "$vp" = "desktop" ]; then
        chrome-devtools-axi emulate --viewport "1440x900x1" --cpu 1 >/dev/null 2>&1
      else
        chrome-devtools-axi emulate --viewport "390x844x3,mobile,touch" --cpu 4 --network "Fast 4G" >/dev/null 2>&1
      fi
      chrome-devtools-axi perf-start --no-auto-stop --file "$prefix-trace.json.gz" >/dev/null 2>&1
      chrome-devtools-axi open "$url" >/dev/null 2>&1
      sleep "$SETTLE_SECONDS"
      chrome-devtools-axi perf-stop --file "$prefix-trace.json.gz" > "$prefix-report.txt" 2>&1
      chrome-devtools-axi console > "$prefix-console.txt" 2>&1
      chrome-devtools-axi eval "async () => { const nav = performance.getEntriesByType('navigation')[0]; const res = performance.getEntriesByType('resource'); const by = {}; let total = 0; let js = 0; for (const r of res) { const k = r.initiatorType; by[k] = (by[k] || 0) + (r.transferSize || 0); total += r.transferSize || 0; if (k === 'script') js += r.transferSize || 0; } const fcp = performance.getEntriesByName('first-contentful-paint')[0]; const lcpEntry = await new Promise((resolve) => { let last = null; let obs = null; try { obs = new PerformanceObserver((list) => { for (const e of list.getEntries()) last = e; }); obs.observe({ type: 'largest-contentful-paint', buffered: true }); } catch {} const done = () => { try { if (obs) { for (const e of obs.takeRecords()) last = e; obs.disconnect(); } } catch {} resolve(last); }; setTimeout(done, 150); }); return { path: location.pathname + location.search, ttfb: nav ? Math.round(nav.responseStart) : null, fcp: fcp ? Math.round(fcp.startTime) : null, lcp: lcpEntry ? Math.round(lcpEntry.startTime) : null, requests: res.length, transferKB: Math.round(total / 1024), jsKB: Math.round(js / 1024), byKB: Object.fromEntries(Object.entries(by).map(([k, v]) => [k, Math.round(v / 1024)])), largest: res.map(r => ({ u: r.name.replace(location.origin, ''), kb: Math.round((r.transferSize || 0) / 1024), d: Math.round(r.duration) })).sort((a, b) => b.kb - a.kb).slice(0, 12) }; }" --full > "$prefix-metrics.txt" 2>&1
      chrome-devtools-axi stop >/dev/null 2>&1

      if ! metrics_row="$(node "$SCRIPT_DIR/perf-audit-metrics.mjs" "$prefix-metrics.txt")"; then
        metrics_failures=$((metrics_failures + 1))
        echo "warning: no metrics payload for pass=$pass $name $vp (see $prefix-metrics.txt)" >&2
      fi
      read -r ttfb fcp lcp requests jskb <<< "$metrics_row"
      console_lines="$(wc -l < "$prefix-console.txt" | tr -d ' ')"
      printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$pass" "$name" "$vp" "$ttfb" "$fcp" "$lcp" "$requests" "$jskb" "$console_lines" >> "$OUT/summary.tsv"
      echo "done pass=$pass $name $vp ttfb=${ttfb}ms lcp=${lcp}ms js=${jskb}KB"
    done
  done
done

echo "Audit artifacts in $OUT; summary: $OUT/summary.tsv"
echo "Compare each metric against the 2026-12-29 round-2 baseline and the budgets in README (mobile LCP < 2000 ms, TTFB < 500 ms, 0 long tasks > 80 ms during hydration, JS <= 275 KB gz enforced / 200 KB gz stretch)."
if [ "$metrics_failures" -gt 0 ]; then
  echo "error: $metrics_failures run(s) produced no metrics payload; summary.tsv has n/a rows — re-run those passes and inspect the -metrics.txt files" >&2
  exit 1
fi
