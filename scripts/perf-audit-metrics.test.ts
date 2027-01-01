// @vitest-environment node
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  formatMetricsRow,
  main,
  parseEvalMetrics,
  parseEvalResultText,
} from "./perf-audit-metrics.mjs";

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

const PAYLOAD = JSON.stringify({
  path: "/search?q=business%20cards",
  ttfb: 180,
  fcp: 640,
  lcp: 1450,
  requests: 42,
  transferKB: 900,
  jsKB: 254,
});

function toonWrapped(payload: string) {
  return `result: ${JSON.stringify(payload)}\n`;
}

describe("perf audit metrics parsing", () => {
  it("unwraps the TOON result string into the JSON payload", () => {
    expect(parseEvalResultText(toonWrapped(PAYLOAD))).toBe(PAYLOAD);
    expect(
      parseEvalResultText(`${toonWrapped(PAYLOAD)}help[1]:\n  run more\n`)
    ).toBe(PAYLOAD);
  });

  it("parses the TOON-wrapped eval output into metric columns", () => {
    expect(parseEvalMetrics(toonWrapped(PAYLOAD))).toEqual({
      path: "/search?q=business%20cards",
      ttfb: 180,
      fcp: 640,
      lcp: 1450,
      requests: 42,
      jsKb: 254,
    });
  });

  it("parses a double-encoded payload and treats missing metrics as null", () => {
    const doubled = toonWrapped(JSON.stringify(JSON.stringify({ lcp: 0 })));
    expect(parseEvalMetrics(doubled)).toMatchObject({
      fcp: null,
      lcp: 0,
      jsKb: null,
    });
  });

  it("rejects output without a usable result payload", () => {
    expect(() => parseEvalResultText("error: no active session")).toThrow();
    expect(() => parseEvalMetrics('result: "not json"')).toThrow();
    expect(() => parseEvalMetrics('result: "[1,2]"')).toThrow();
  });

  it("formats n/a columns when metrics are unavailable", () => {
    expect(formatMetricsRow(null)).toBe("n/a n/a n/a n/a n/a");
  });

  it("warns and exits non-zero when the metrics file has no payload", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "perf-audit-metrics-"));
    tempDirs.push(dir);
    const file = path.join(dir, "p1-home-desktop-metrics.txt");
    await writeFile(file, "error: page crashed\n");
    const stderr = vi
      .spyOn(process.stderr, "write")
      .mockImplementation(() => true);
    const stdout = vi
      .spyOn(process.stdout, "write")
      .mockImplementation(() => true);
    try {
      expect(main([file])).toBe(1);
      expect(String(stderr.mock.calls[0]?.[0])).toContain(
        "could not extract metrics"
      );
      expect(String(stdout.mock.calls[0]?.[0])).toBe("n/a n/a n/a n/a n/a\n");
    } finally {
      stderr.mockRestore();
      stdout.mockRestore();
    }
  });
});
