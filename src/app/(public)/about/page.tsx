import { Container } from "@/components/container";
import { CustomerTestimonials } from "@/components/customer-testimonials";
import { Heading } from "@/components/heading";
import { PostHogButton } from "@/components/posthog-button";
import { Section } from "@/components/section";
import { SectionHeader } from "@/components/section-header";
import aboutImage from "@/images/about.webp";
import { isStorefrontEnabled } from "@/lib/storefront";
import { OUR_VALUES, TESTIMONIALS } from "@/utils/constants";
import { ogImageUrl } from "@/utils/ogImageUrl";
import Image from "next/image";
import type { ReactNode } from "react";

export async function generateMetadata() {
  const pageTitle = "About";
  const title = `${pageTitle} | Gemprint`;
  const ogImageTitle = "Experts in Print";
  const description =
    "Learn more about Gemprint, our mission, and our commitment to quality printing services in Canada.";
  const cta1 = "See the products";
  const cta2 = "Contact Us";

  return {
    title: pageTitle,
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

function Highlight({ children }: { children: ReactNode }) {
  return (
    <span className="relative inline-block">
      <span className="relative z-10">{children}</span>
      <span
        aria-hidden="true"
        className="absolute inset-x-0 bottom-0 z-0 h-2.5 bg-primary/70"
      />
    </span>
  );
}

export default function About() {
  const storefrontEnabled = isStorefrontEnabled();

  return (
    <>
      <Section id="about" className="border-b">
        <Container
          className={`flex flex-col items-center gap-10 md:flex-row md:gap-12 lg:pb-16 ${
            storefrontEnabled ? "lg:pt-[var(--header-offset)]" : "lg:pt-[9rem]"
          }`}
        >
          <div className="w-full md:w-1/2">
            <p className="mb-3 font-mono text-sm text-muted-foreground">
              Printed in Toronto since 2017
            </p>
            <Heading as="h1">Experts in Print</Heading>
            <p className="mb-6 text-pretty text-lg font-semibold text-foreground">
              Partner with Gemprint{" "}
              <u className="decoration-primary decoration-2 underline-offset-4">
                today
              </u>
              , and let us achieve <Highlight>success together</Highlight>.
            </p>
            <div className="mb-8 space-y-4 leading-relaxed text-muted-foreground lg:text-lg">
              <p>
                We are a dedicated team of professionals committed to
                contributing to your triumphs. Our mission is to provide
                unparalleled quality and service without breaking the bank.
              </p>
              <p>
                With a firm commitment to excellence, we tailor our services to
                suit your unique requirements. Your needs are our priority, and
                we strive to offer precisely what you require.
              </p>
            </div>
            <div className="flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-center">
              <PostHogButton
                text="See the products"
                url="/print-products"
                eventName="see the products click"
                variant="outline"
              />
              <PostHogButton
                text="Contact Us"
                url="/contact-us"
                eventName="contact us click"
              />
            </div>
          </div>
          <div className="relative w-full md:w-1/2">
            <span
              aria-hidden="true"
              className="absolute -left-3 -top-3 size-6 border-l-2 border-t-2 border-foreground/40"
            />
            <span
              aria-hidden="true"
              className="absolute -right-3 -top-3 size-6 border-r-2 border-t-2 border-foreground/40"
            />
            <span
              aria-hidden="true"
              className="absolute -bottom-3 -left-3 size-6 border-b-2 border-l-2 border-foreground/40"
            />
            <span
              aria-hidden="true"
              className="absolute -bottom-3 -right-3 size-6 border-b-2 border-r-2 border-foreground/40"
            />
            <Image
              className="aspect-[4/3] w-full rounded-2xl object-cover"
              src={aboutImage}
              width={2560}
              height={1707}
              alt="About section image"
              sizes="(max-width: 768px) 100vw, 50vw"
              placeholder="blur"
            />
          </div>
        </Container>
      </Section>
      <Section className="border-b bg-muted" id="our-values">
        <Container className="flex flex-col px-4 py-8 md:py-12 lg:py-12">
          <SectionHeader>
            <Heading as="h2">
              Our <Highlight>Core Values</Highlight>.
            </Heading>
            <Heading as="p">
              The principles that guide everything we do at Gemprint, from
              client interactions to production processes.
            </Heading>
          </SectionHeader>
          <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-4">
            {OUR_VALUES.map((value) => (
              <div
                key={value.title}
                className="rounded-xl border bg-card p-6 transition-colors hover:border-primary/40"
              >
                <div className="mb-4 inline-flex items-center justify-center rounded-lg bg-muted p-3 text-primary">
                  {value.icon}
                </div>
                <h3 className="mb-3 text-xl font-bold text-foreground">
                  {value.title}
                </h3>
                <p className="text-muted-foreground">{value.description}</p>
              </div>
            ))}
          </div>
        </Container>
      </Section>
      <CustomerTestimonials testimonials={TESTIMONIALS} defaultColumns={3} />
    </>
  );
}
