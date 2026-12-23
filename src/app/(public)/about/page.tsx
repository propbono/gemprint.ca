import { AboutPage } from "@/components/about/about-page";
import aboutImage from "@/images/about.webp";
import { ogImageUrl } from "@/utils/ogImageUrl";

export async function generateMetadata() {
  const pageTitle = "About Gemprint | Toronto Printing with Care";
  const title = pageTitle;
  const ogImageTitle = pageTitle;
  const description =
    "Learn about Gemprint, a Toronto print shop helping people and businesses create thoughtful print with clear choices, artwork checks and local pickup.";
  const cta1 = "Explore print products";
  const cta2 = "Talk to our team";

  return {
    title: { absolute: pageTitle },
    description,
    alternates: {
      canonical: "/about",
    },
    openGraph: {
      title,
      description,
      images: [
        {
          url: ogImageUrl({
            title: ogImageTitle,
            description,
            cta1,
            cta2,
            img: aboutImage.src,
          }),
          width: 1200,
          height: 630,
          alt: title,
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [
        ogImageUrl({
          title: ogImageTitle,
          description,
          cta1,
          cta2,
          img: aboutImage.src,
        }),
      ],
    },
  };
}

export default function About() {
  return <AboutPage />;
}
