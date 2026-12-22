import { ogImageUrl } from "@/utils/ogImageUrl";
import type { Metadata } from "next";

const SITE_DESCRIPTION =
  "Toronto print shop for business cards, flyers, brochures, signage and promo products. Fast local pickup, plus shipping across Canada and the USA.";

const SITE_TITLE = "Printing in Toronto & the GTA | Gemprint";

export const defaultMetadata: Metadata = {
  title: {
    template: "%s | Gemprint",
    default: SITE_TITLE,
  },
  description: SITE_DESCRIPTION,
  authors: [{ name: "Gemprint" }],
  creator: "Gemprint",
  publisher: "Gemprint",
  formatDetection: {
    email: true,
    address: true,
    telephone: true,
  },
  metadataBase: new URL("https://gemprint.ca"),
  openGraph: {
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    url: "https://gemprint.ca",
    siteName: "Gemprint",
    locale: "en_CA",
    type: "website",
    images: [
      {
        url: ogImageUrl({
          title: SITE_TITLE,
          description: SITE_DESCRIPTION,
        }),
        width: 1200,
        height: 630,
        alt: SITE_TITLE,
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    images: [
      ogImageUrl({
        title: SITE_TITLE,
        description: SITE_DESCRIPTION,
      }),
    ],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-video-preview": -1,
      "max-image-preview": "large",
      "max-snippet": -1,
    },
  },
};
