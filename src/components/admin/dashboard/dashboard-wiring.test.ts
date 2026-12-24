// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
// Import the config first to break the collection <-> config import cycle the
// same way the app does (see src/payload/order-list-config.test.ts).
import configPromise from "../../../../payload.config";
import {
  type LauncherConfig,
  buildLauncherGroups,
} from "./CollectionsLauncher";

const DASHBOARD_COMPONENT =
  "@/components/admin/dashboard/OperatorDashboard#OperatorDashboard";

describe("dashboard wiring", () => {
  it("registers the custom dashboard view in payload.config.ts", async () => {
    const config = await configPromise;
    const dashboard = (
      config.admin.components as {
        views?: { dashboard?: { Component?: unknown } };
      }
    )?.views?.dashboard;
    expect(dashboard?.Component).toBe(DASHBOARD_COMPONENT);
  });

  it("includes the dashboard component in the generated admin import map", () => {
    const importMap = readFileSync(
      resolve(process.cwd(), "src/app/(payload)/admin/importMap.js"),
      "utf8"
    );
    expect(importMap).toContain(DASHBOARD_COMPONENT);
    expect(importMap).toContain(
      "@/components/admin/dashboard/OperatorDashboard"
    );
  });

  it("launches every configured collection and global with a resolvable href", async () => {
    const config = await configPromise;
    const groups = buildLauncherGroups(config as unknown as LauncherConfig);
    const items = groups.flatMap((group) => group.items);

    for (const collection of config.collections) {
      expect(items).toContainEqual(
        expect.objectContaining({
          kind: "collection",
          slug: collection.slug,
          href: `/admin/collections/${collection.slug}`,
        })
      );
    }
    for (const global of config.globals) {
      expect(items).toContainEqual(
        expect.objectContaining({
          kind: "global",
          slug: global.slug,
          href: `/admin/globals/${global.slug}`,
        })
      );
    }

    // Nothing is skipped: the launcher lists exactly the config's collections
    // and globals (including hidden ones like pending-uploads).
    expect(items).toHaveLength(
      config.collections.length + config.globals.length
    );
    expect(items.map((item) => item.slug).sort()).toEqual(
      [
        ...config.collections.map((collection) => collection.slug),
        ...config.globals.map((global) => global.slug),
      ].sort()
    );
  });
});
