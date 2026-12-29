import { CartProvider } from "@/components/cart/cart-provider";
import { PostHogProvider } from "@/components/posthog-provider";
import { Toaster } from "@/components/ui/toaster";
import { cn } from "@/utils/cn";
import type { Metadata } from "next";
import { Ubuntu, Ubuntu_Mono } from "next/font/google";
import type { ReactNode } from "react";
import "../globals.css";
import { defaultMetadata } from "../metadata";

// Match the storefront layout: preload only Ubuntu 400/700 and load Ubuntu
// 500 and Ubuntu Mono without a high-priority preload.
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
 * Distraction-free root layout for the checkout route group: no site header or
 * footer, just the storefront design tokens, the cart provider and the
 * checkout's own `CheckoutHeader`.
 */
export default function CheckoutLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en">
      <body
        className={cn(
          "layout-grid rebuild",
          ubuntu.className,
          ubuntu.variable,
          ubuntuMedium.variable,
          ubuntuMono.variable
        )}
      >
        <PostHogProvider>
          <CartProvider>
            <main className="main">{children}</main>
          </CartProvider>
          <Toaster />
        </PostHogProvider>
      </body>
    </html>
  );
}
