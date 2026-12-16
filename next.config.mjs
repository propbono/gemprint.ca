import { withPayload } from "@payloadcms/next/withPayload";

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Next 16 auto-generates AGENTS.md at the project root by default; this
  // repo does not use it.
  agentRules: false,
  experimental: {
    agentUpgrade: false,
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

export default withPayload(nextConfig);
