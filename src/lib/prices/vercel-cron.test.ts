// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("vercel.json crons", () => {
  it("no longer schedules the nightly /api/prices/refresh cron", () => {
    const config = JSON.parse(
      readFileSync(resolve(process.cwd(), "vercel.json"), "utf8")
    ) as { crons?: Array<{ path?: string; schedule?: string }> };
    const paths = (config.crons ?? []).map((cron) => cron.path);
    expect(paths).not.toContain("/api/prices/refresh");
    expect(paths).toContain("/api/storefront/uploads/sweep");
    expect(paths).toContain("/api/wave/status-sweep");
  });
});
