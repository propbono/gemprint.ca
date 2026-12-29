import { withPayload } from "@payloadcms/next/withPayload";

/**
 * Content-Security-Policy for the storefront and public API routes.
 *
 * A "reasonable" (not strict-nonce) policy: Next.js App Router emits inline
 * bootstrap/streaming scripts (`self.__next_f.push(...)`) that have no nonce
 * hook without a middleware, and radix/embla set inline style
 * attributes, so `script-src` and `style-src` both need `'unsafe-inline'`.
 * `script-src` does NOT include `'unsafe-eval'` on the storefront.
 *
 * Allowances (documented per directive):
 * - connect-src: PostHog (`/ingest` is first-party via the rewrites below, but
 *   posthog-js may still call its regional hosts directly), Stripe Checkout
 *   redirect targets, and the R2/S3 presigned-upload endpoint (the browser
 *   PUTs artwork PDFs straight to it).
 * - frame-src/form-action: Stripe Checkout (`checkout.stripe.com`,
 *   `js.stripe.com`).
 */
function storefrontCsp() {
  const s3Origin = originOf(process.env.S3_ENDPOINT);
  const connect = [
    "'self'",
    "https://us.i.posthog.com",
    "https://us-assets.i.posthog.com",
    "https://us.posthog.com",
    "https://checkout.stripe.com",
    "https://api.stripe.com",
    "https://*.r2.cloudflarestorage.com",
    ...(s3Origin ? [s3Origin] : []),
  ];
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    "img-src 'self' data: blob:",
    "media-src 'self' data: blob:",
    "worker-src 'self' blob:",
    `connect-src ${connect.join(" ")}`,
    "frame-src 'self' https://checkout.stripe.com https://js.stripe.com",
    "frame-ancestors 'self'",
    "form-action 'self' https://checkout.stripe.com",
    "manifest-src 'self'",
  ].join("; ");
}

/**
 * Content-Security-Policy for the Payload admin (`/admin`).
 *
 * Deliberately looser than the storefront: the admin ships inline styles and
 * scripts, and its code/JSON editors (Monaco) run web workers and may use
 * `eval`, so `script-src` includes `'unsafe-inline'`, `'unsafe-eval'` and
 * `blob:` plus a `worker-src` of `'self' blob:`. This is operator-only (behind
 * Payload auth) and is scoped to `/admin` only.
 */
function adminCsp() {
  const s3Origin = originOf(process.env.S3_ENDPOINT);
  const connect = [
    "'self'",
    "https://us.i.posthog.com",
    "https://us-assets.i.posthog.com",
    "https://us.posthog.com",
    "https://*.r2.cloudflarestorage.com",
    ...(s3Origin ? [s3Origin] : []),
  ];
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    "img-src 'self' data: blob:",
    "media-src 'self' data: blob:",
    "worker-src 'self' blob:",
    `connect-src ${connect.join(" ")}`,
    "frame-src 'self' blob: data:",
    "frame-ancestors 'self'",
    "form-action 'self'",
    "manifest-src 'self'",
  ].join("; ");
}

/** The origin portion of a URL, or `null` when it is not a valid absolute URL. */
function originOf(value) {
  if (typeof value !== "string" || value.trim() === "") return null;
  try {
    return new URL(value.trim()).origin;
  } catch {
    return null;
  }
}

/**
 * Security headers applied to every route (storefront, API, and admin alike).
 * `X-Frame-Options` is redundant with the CSP `frame-ancestors 'self'` for
 * modern browsers but kept for older clients.
 */
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=()",
  },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "X-DNS-Prefetch-Control", value: "on" },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Next 16 auto-generates AGENTS.md at the project root by default; this
  // repo does not use it.
  agentRules: false,
  experimental: {
    agentUpgrade: false,
  },
  // Hide the framework header. Payload's `withPayload` otherwise adds its own
  // `X-Powered-By: Next.js, Payload` header unless this is explicitly false.
  poweredByHeader: false,
  async headers() {
    return [
      {
        // Everything except the admin panel. Negative lookahead keeps the
        // looser admin CSP scoped to `/admin` only.
        source: "/((?!admin).*)",
        headers: [
          ...securityHeaders,
          { key: "Content-Security-Policy", value: storefrontCsp() },
        ],
      },
      {
        source: "/admin/:path*",
        headers: [
          ...securityHeaders,
          { key: "Content-Security-Policy", value: adminCsp() },
        ],
      },
      {
        // Card photography and its responsive width variants
        // (`scripts/optimize-images.mjs`) are static and replaced by new
        // filenames rather than edited in place; cache them for a week with a
        // stale-while-revalidate tail instead of Next's default
        // `max-age=0, must-revalidate` (which revalidated 20+ images on every
        // repeat view).
        source: "/images/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=604800, stale-while-revalidate=86400",
          },
        ],
      },
    ];
  },
  async rewrites() {
    return [
      {
        source: "/ingest/static/:path*",
        destination: "https://us-assets.i.posthog.com/static/:path*",
      },
      {
        source: "/ingest/:path*",
        destination: "https://us.i.posthog.com/:path*",
      },
      {
        source: "/ingest/decide",
        destination: "https://us.i.posthog.com/decide",
      },
    ];
  },
  // Legacy product URLs that used to be linked from the business-cards
  // carousel and were indexed by Search Console before 404ing. Send them to
  // the business-cards category page permanently.
  async redirects() {
    const legacyProductPaths = [
      "aq-business-cards",
      "uv-business-cards",
      "matte-laminated-business-cards",
      "1matte-laminated-business-cards",
    ];
    return legacyProductPaths.map((product) => ({
      source: `/print-products/business-cards/${product}`,
      destination: "/print-products/business-cards",
      permanent: true,
    }));
  },
  // This is required to support PostHog trailing slash API requests
  skipTrailingSlashRedirect: true,
};

/**
 * `@payloadcms/next`'s `withPayload` unconditionally appends a `/:path*` rule
 * with `Accept-CH: Sec-CH-Prefers-Color-Scheme`, `Vary: Sec-CH-Prefers-Color-Scheme`
 * and `Critical-CH: Sec-CH-Prefers-Color-Scheme`. `Critical-CH` makes Chrome
 * restart the first navigation once the hint is echoed, costing ~0.9 s of
 * simulated mobile LCP/FCP on every route. The storefront theme is applied on
 * the client, so the hint buys nothing; strip those headers from the wrapped
 * config while keeping every other Payload/Next header rule intact.
 */
function withoutColorSchemeHint(config) {
  const wrappedHeaders = config.headers;
  return {
    ...config,
    headers: async () => {
      const rules = wrappedHeaders ? await wrappedHeaders() : [];
      return rules
        .map((rule) => ({
          ...rule,
          headers: (rule.headers ?? []).filter((header) => {
            const key = String(header.key).toLowerCase();
            if (key === "accept-ch" || key === "critical-ch") return false;
            if (
              key === "vary" &&
              String(header.value)
                .split(",")
                .some(
                  (value) =>
                    value.trim().toLowerCase() === "sec-ch-prefers-color-scheme"
                )
            ) {
              return false;
            }
            return true;
          }),
        }))
        .filter((rule) => rule.headers.length > 0);
    },
  };
}

export default withoutColorSchemeHint(withPayload(nextConfig));
