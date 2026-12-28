// @vitest-environment node
import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
// Import the config first to break the collection <-> config import cycle the
// same way the app does (see order-list-config.test.ts).
import configPromise from "../../payload.config";

const LOGO_COMPONENT = "@/components/admin/gemprint-logo#GemprintLogo";
const ICON_COMPONENT = "@/components/admin/gemprint-icon#GemprintIcon";

/**
 * The Payload admin must look like Gemprint, not Payload: the login page logo
 * and the navigation icon are the Gemprint graphics components, the page title
 * carries the Gemprint suffix, and the custom dashboard view stays wired.
 */
describe("admin branding config", () => {
  it("replaces Payload's login logo with the Gemprint logo", async () => {
    const config = await configPromise;
    expect(config.admin.components.graphics.Logo).toBe(LOGO_COMPONENT);
  });

  it("replaces Payload's navigation icon with the Gemprint icon", async () => {
    const config = await configPromise;
    expect(config.admin.components.graphics.Icon).toBe(ICON_COMPONENT);
  });

  it("keeps the Gemprint admin title suffix and the custom dashboard view", async () => {
    const config = await configPromise;
    expect(config.admin.meta.titleSuffix).toBe(" | Gemprint Admin");
    expect(config.admin.components.views.dashboard.Component).toBe(
      "@/components/admin/dashboard/OperatorDashboard#OperatorDashboard"
    );
  });

  it("has a generated import map entry for both graphics components", async () => {
    // A stale importMap.js silently falls back to Payload's default graphics,
    // so the committed map must resolve every custom admin component path.
    const importMap = await readFile(
      path.resolve(process.cwd(), "src/app/(payload)/admin/importMap.js"),
      "utf8"
    );
    expect(importMap).toContain(`"${LOGO_COMPONENT}"`);
    expect(importMap).toContain(`"${ICON_COMPONENT}"`);
  });
});
