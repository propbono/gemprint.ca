import { describe, expect, it } from "vitest";
import nextConfig from "./next.config.mjs";

function headersByKey(rule) {
  return Object.fromEntries(
    (rule?.headers ?? []).map((header) => [header.key, header.value])
  );
}

describe("next.config security headers", () => {
  it("disables the powered-by header", () => {
    expect(nextConfig.poweredByHeader).toBe(false);
  });

  it("scopes a storefront and an admin CSP with the common security headers", async () => {
    const rules = await nextConfig.headers();

    const storefront = rules.find((rule) => rule.source === "/((?!admin).*)");
    const admin = rules.find((rule) => rule.source === "/admin/:path*");

    expect(storefront).toBeDefined();
    expect(admin).toBeDefined();

    const storefrontHeaders = headersByKey(storefront);
    expect(storefrontHeaders["X-Content-Type-Options"]).toBe("nosniff");
    expect(storefrontHeaders["Referrer-Policy"]).toBe(
      "strict-origin-when-cross-origin"
    );
    expect(storefrontHeaders["X-Frame-Options"]).toBe("SAMEORIGIN");
    expect(storefrontHeaders["Permissions-Policy"]).toContain("camera=()");
    expect(storefrontHeaders["Permissions-Policy"]).toContain("microphone=()");
    expect(storefrontHeaders["Permissions-Policy"]).toContain("geolocation=()");
    expect(storefrontHeaders["Cross-Origin-Opener-Policy"]).toBe("same-origin");
    expect(storefrontHeaders["X-DNS-Prefetch-Control"]).toBe("on");

    const storefrontCsp = storefrontHeaders["Content-Security-Policy"];
    expect(storefrontCsp).toContain("default-src 'self'");
    expect(storefrontCsp).toContain("script-src 'self' 'unsafe-inline'");
    // The storefront must not allow eval.
    expect(storefrontCsp).not.toContain("'unsafe-eval'");
    expect(storefrontCsp).toContain("checkout.stripe.com");
    expect(storefrontCsp).toContain("r2.cloudflarestorage.com");
    expect(storefrontCsp).toContain("frame-ancestors 'self'");

    const adminHeaders = headersByKey(admin);
    expect(adminHeaders["X-Content-Type-Options"]).toBe("nosniff");
    expect(adminHeaders["Content-Security-Policy"]).toContain("'unsafe-eval'");
    expect(adminHeaders["Content-Security-Policy"]).toContain("worker-src");
  });

  it("caches image assets and their responsive variants for a week", async () => {
    const rules = await nextConfig.headers();

    const images = rules.find((rule) => rule.source === "/images/:path*");
    expect(images).toBeDefined();

    const imagesHeaders = headersByKey(images);
    expect(imagesHeaders["Cache-Control"]).toContain("public");
    expect(imagesHeaders["Cache-Control"]).toContain("max-age=604800");
    expect(imagesHeaders["Cache-Control"]).toContain("stale-while-revalidate");
  });

  it("does not emit an X-Powered-By header anywhere", async () => {
    const rules = await nextConfig.headers();
    for (const rule of rules) {
      for (const header of rule.headers) {
        expect(header.key.toLowerCase()).not.toBe("x-powered-by");
      }
    }
  });

  it("does not opt every response into a Critical-CH navigation restart", async () => {
    // `@payloadcms/next`'s withPayload adds Accept-CH/Critical-CH for
    // Sec-CH-Prefers-Color-Scheme globally; the storefront theme is client-side
    // so the hint is unnecessary and Critical-CH forces Chrome to restart the
    // first navigation (~0.9 s simulated LCP/FCP).
    const rules = await nextConfig.headers();
    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) {
      for (const header of rule.headers) {
        const key = header.key.toLowerCase();
        expect(key).not.toBe("accept-ch");
        expect(key).not.toBe("critical-ch");
        if (key === "vary") {
          expect(String(header.value).toLowerCase()).not.toContain(
            "sec-ch-prefers-color-scheme"
          );
        }
      }
    }
  });
});
