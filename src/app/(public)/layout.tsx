import { CartProvider } from "@/components/cart/cart-provider";
import { Footer } from "@/components/footer";
import { JsonLd } from "@/components/json-ld";
import { PostHogProvider } from "@/components/posthog-provider";
import { RebuildHeader } from "@/components/rebuild-header";
import type { RebuildHeaderCategory } from "@/components/rebuild-header/types";
import { Toaster } from "@/components/ui/toaster";
import { getStorefrontCatalog } from "@/lib/storefront-catalog";
import { cn } from "@/utils/cn";
import { DEFAULT_LD_SCHEMA, FOOTER_LINKS } from "@/utils/constants";
import type { Metadata } from "next";
import { Ubuntu, Ubuntu_Mono } from "next/font/google";
import type { ReactNode } from "react";
import "../globals.css";
import { defaultMetadata } from "../metadata";

// Preload only the two above-the-fold Ubuntu faces (400 body + 700 headings).
// Ubuntu 500 and Ubuntu Mono are still loaded with `display: "swap"` but not
// preloaded, so they stay off the high-priority critical path.
const ubuntu = Ubuntu({
  weight: ["400", "700"],
  display: "swap",
  style: "normal",
  subsets: ["latin"],
  variable: "--font-ubuntu",
});

const ubuntuMedium = Ubuntu({
  weight: "500",
  display: "swap",
  style: "normal",
  subsets: ["latin"],
  variable: "--font-ubuntu-medium",
  preload: false,
});

const ubuntuMono = Ubuntu_Mono({
  weight: ["400", "700"],
  display: "swap",
  style: "normal",
  subsets: ["latin"],
  variable: "--font-ubuntu-mono",
  preload: false,
});

export const metadata: Metadata = defaultMetadata;

/**
 * The catalogue shell is cacheable: the header no longer reads the session
 * cookie during SSR (`HeaderAccountProvider` fetches `/api/account/me` on the
 * client), so these pages can be served from the CDN / ISR cache. Operator
 * edits invalidate it immediately via `revalidateStorefrontCache()` in the
 * Payload hooks; otherwise it refreshes every 5 minutes. Routes that read
 * per-request state (`/search` searchParams, cart/checkout/account cookies)
 * stay dynamic on their own.
 */
export const revalidate = 300;

function toHeaderCategories(
  catalog: Awaited<ReturnType<typeof getStorefrontCatalog>>
): RebuildHeaderCategory[] {
  return catalog.map((category) => ({
    slug: category.slug,
    name: category.name,
    description: category.description,
    image: category.image,
    fromPrice: category.fromPrice,
    blurb: category.blurb,
    featured: category.featured,
    products: category.products.map((product) => ({
      slug: product.slug,
      name: product.name,
      description: product.description,
      image: product.image ?? category.image,
      fromPrice: product.fromPrice ?? null,
    })),
  }));
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  const headerCategories = toHeaderCategories(await getStorefrontCatalog());

  return (
    <html lang="en">
      <body
        className={cn(
          "layout-grid",
          ubuntu.className,
          ubuntu.variable,
          ubuntuMedium.variable,
          ubuntuMono.variable
        )}
      >
        <PostHogProvider>
          <CartProvider>
            <RebuildHeader categories={headerCategories} className="header" />
            <main className="main">{children}</main>
            <Footer links={FOOTER_LINKS} className="footer" />
          </CartProvider>
          <Toaster />
        </PostHogProvider>
        <JsonLd id="schema-default" data={DEFAULT_LD_SCHEMA} />
      </body>
    </html>
  );
}
