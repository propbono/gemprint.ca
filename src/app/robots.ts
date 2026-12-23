import { SITEMAP_URL } from "@/lib/sitemap";
import type { MetadataRoute } from "next";

/**
 * Crawler rules for the public storefront. Private/utility areas are
 * disallowed (robots only affects crawlers — customers can still reach them);
 * `/account` and `/checkout` also cover their subpaths (order details, order
 * confirmation). The catalogue itself (`/print-products` and below) stays
 * crawlable and is advertised through the sitemap.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/admin/", "/api/", "/account", "/cart", "/checkout"],
    },
    sitemap: SITEMAP_URL,
  };
}
