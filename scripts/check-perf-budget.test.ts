// @vitest-environment node
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import {
  AUDIT_BUDGETS,
  DEFAULT_JS_BUDGET_KB,
  evaluateBudget,
  extractScriptPaths,
  findBuiltHtmlFiles,
  formatReport,
  measureInitialJs,
  parseBudgetKb,
} from "./check-perf-budget.mjs";

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

async function fixtureNextDir() {
  const nextDir = await mkdtemp(path.join(tmpdir(), "perf-budget-"));
  tempDirs.push(nextDir);
  const chunksDir = path.join(nextDir, "static", "chunks");
  const appDir = path.join(nextDir, "server", "app");
  await mkdir(chunksDir, { recursive: true });
  await mkdir(path.join(appDir, "print-products"), { recursive: true });
  await writeFile(path.join(chunksDir, "shared.js"), "a".repeat(4096));
  await writeFile(path.join(chunksDir, "page.js"), "b".repeat(2048));
  const sharedGz = gzipSync("a".repeat(4096)).length;
  const pageGz = gzipSync("b".repeat(2048)).length;
  await writeFile(
    path.join(appDir, "index.html"),
    '<html><head><script src="/_next/static/chunks/shared.js"></script></head><body><script src="/_next/static/chunks/page.js?dpl=1"></script></body></html>'
  );
  await writeFile(
    path.join(appDir, "print-products", "index.html"),
    '<html><head><script src="/_next/static/chunks/shared.js"></script></head></html>'
  );
  return { nextDir, appDir, sharedGz, pageGz };
}

describe("perf budget script helpers", () => {
  it("extracts unique local Next script paths and ignores external scripts", () => {
    const html =
      '<script src="/_next/static/chunks/a.js"></script><script src="https://example.com/x.js"></script><script src="/_next/static/chunks/a.js?x=1"></script>';
    expect(extractScriptPaths(html)).toEqual(["/_next/static/chunks/a.js"]);
  });

  it("evaluates the budget with one-decimal KB and headroom", () => {
    expect(evaluateBudget(1024 * 100, 120)).toEqual({
      ok: true,
      measuredKb: 100,
      budgetKb: 120,
      headroomKb: 20,
    });
    expect(evaluateBudget(1024 * 121, 120).ok).toBe(false);
  });

  it("measures the largest built route's initial JS gzip size", async () => {
    const { nextDir, appDir, sharedGz, pageGz } = await fixtureNextDir();
    const result = measureInitialJs({ nextDir, appDir, budgetKb: 10 });
    expect(result.worst.route).toBe("/");
    expect(result.worst.scriptCount).toBe(2);
    expect(result.worst.bytes).toBe(sharedGz + pageGz);
    expect(result.routes.map((r) => r.route).sort()).toEqual([
      "/",
      "/print-products",
    ]);
    expect(result.evaluation.ok).toBe(true);
  });

  it("fails evaluation when a route exceeds the budget", async () => {
    const { nextDir, appDir } = await fixtureNextDir();
    const result = measureInitialJs({ nextDir, appDir, budgetKb: 0.01 });
    expect(result.evaluation.ok).toBe(false);
  });

  it("fails when a route references a script missing from disk", async () => {
    const { nextDir, appDir } = await fixtureNextDir();
    await writeFile(
      path.join(appDir, "stale.html"),
      '<html><script src="/_next/static/chunks/renamed.js"></script></html>'
    );
    const result = measureInitialJs({ nextDir, appDir, budgetKb: 10 });
    expect(result.missingRoutes).toEqual(["/stale"]);
    expect(result.evaluation.ok).toBe(false);
    const report = formatReport(result);
    expect(report).toContain("MISSING ASSETS");
    expect(report).toContain("/stale");
  });

  it("returns no built HTML files when the app directory is missing", async () => {
    const { nextDir } = await fixtureNextDir();
    expect(findBuiltHtmlFiles(path.join(nextDir, "server", "missing"))).toEqual(
      []
    );
  });

  it("fails when a route's built HTML references no initial JS", async () => {
    const { nextDir, appDir } = await fixtureNextDir();
    await writeFile(
      path.join(appDir, "rsc-only.html"),
      "<html><body>no scripts here</body></html>"
    );
    const result = measureInitialJs({ nextDir, appDir, budgetKb: 10 });
    expect(result.emptyRoutes).toEqual(["/rsc-only"]);
    expect(result.evaluation.ok).toBe(false);
    const report = formatReport(result);
    expect(report).toContain("NO INITIAL JS FOUND");
    expect(report).toContain("/rsc-only");
  });

  it("accepts both --budget-kb= and space-separated --budget-kb overrides", () => {
    const env = { ...process.env, PERF_JS_BUDGET_KB: undefined };
    expect(parseBudgetKb(["--budget-kb=300"], env)).toBe(300);
    expect(parseBudgetKb(["--budget-kb", "300"], env)).toBe(300);
    expect(parseBudgetKb([], { ...env, PERF_JS_BUDGET_KB: "290" })).toBe(290);
    expect(parseBudgetKb([], env)).toBe(DEFAULT_JS_BUDGET_KB);
    expect(Number.isNaN(parseBudgetKb(["--budget-kb"], env))).toBe(true);
  });

  it("formats a report with the enforced budget, stretch goal and audit budgets", async () => {
    const { nextDir, appDir } = await fixtureNextDir();
    const report = formatReport(
      measureInitialJs({ nextDir, appDir, budgetKb: DEFAULT_JS_BUDGET_KB })
    );
    expect(report).toContain("worst: /");
    expect(report).toContain("within budget");
    expect(report).toContain(`${AUDIT_BUDGETS.stretchJsGzipKb} KB gz`);
    expect(report).toContain(`${AUDIT_BUDGETS.mobileLcpMs} ms`);
    expect(report).toContain(`${AUDIT_BUDGETS.ttfbMs} ms`);
  });
});
