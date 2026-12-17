import { CartProvider } from "@/components/cart";
import { Footer } from "@/components/footer";
import { Header } from "@/components/header";
import { JsonLd } from "@/components/json-ld";
import { PostHogProvider } from "@/components/posthog-provider";
import { Toaster } from "@/components/ui/toaster";
import { isStorefrontEnabled } from "@/lib/storefront";
import { cn } from "@/utils/cn";
import {
  DEFAULT_LD_SCHEMA,
  FOOTER_LINKS,
  HEADER_MENU_ITEMS,
} from "@/utils/constants";
import type { Metadata } from "next";
import { Ubuntu } from "next/font/google";
import type { ReactNode } from "react";
import "../globals.css";
import { defaultMetadata } from "../metadata";

const ubuntu = Ubuntu({
  weight: ["300", "400", "500", "700"],
  display: "swap",
  style: "normal",
  subsets: ["latin"],
});

export const metadata: Metadata = defaultMetadata;

export default function RootLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  const storefrontEnabled = isStorefrontEnabled();
  return (
    <html lang="en">
      <body className={cn("layout-grid", ubuntu.className)}>
        <PostHogProvider>
          <CartProvider>
            <Header
              menuItems={HEADER_MENU_ITEMS}
              storefrontEnabled={storefrontEnabled}
              className="header"
            />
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
