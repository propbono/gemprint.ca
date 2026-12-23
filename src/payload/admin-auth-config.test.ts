// @vitest-environment node
import { describe, expect, it } from "vitest";
// Import the config first to break the collection <-> config import cycle the
// same way the app does (see order-list-config.test.ts).
import configPromise from "../../payload.config";

/**
 * The Payload admin must never bypass authentication: no `admin.autoLogin`
 * option and no `onInit` hook that provisions an admin user behind a flag.
 */
describe("admin authentication config", () => {
  it("never configures admin auto-login", async () => {
    const config = await configPromise;
    expect(config.admin.user).toBe("users");
    expect((config.admin as Record<string, unknown>).autoLogin).toBeUndefined();
  });

  it("has no onInit hook that could create an admin user on boot", async () => {
    const config = await configPromise;
    expect(config.onInit).toBeUndefined();
  });
});
