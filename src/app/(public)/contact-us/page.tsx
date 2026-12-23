import { ContactForm } from "@/components/contact-form";
import { Container } from "@/components/container";
import { Heading } from "@/components/heading";
import { JsonLd } from "@/components/json-ld";
import { Highlight } from "@/components/rebuild-ui";
import { Section } from "@/components/section";
import {
  ADDRESS,
  CONTACT_US_LD_SCHEMA,
  EMAIL,
  OPENING_HOURS_DISPLAY,
  PHONE_DISPLAY,
  PHONE_TEL,
} from "@/utils/constants";
import { ogImageUrl } from "@/utils/ogImageUrl";
import { LuMail, LuPhoneCall } from "react-icons/lu";

// TODO: update email template

export async function generateMetadata() {
  const pageTitle = "Contact Our Toronto Print Shop";
  const title = `${pageTitle} | Gemprint`;
  const description =
    "Contact our Toronto print shop for business cards, flyers, brochures, signage and more. Request a free quote today.";
  return {
    title: pageTitle,
    description,
    alternates: {
      canonical: "/contact-us",
    },
    openGraph: {
      title,
      description,
      images: [
        {
          url: ogImageUrl({ title, description }),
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
      images: [ogImageUrl({ title, description })],
    },
  };
}

export default function ContactUs() {
  return (
    <Section className="bg-muted/60">
      <Container className="grid gap-8 lg:grid-cols-2">
        <div className="rounded-2xl border bg-card p-8 shadow-sm">
          <p className="mb-2 font-mono text-sm text-muted-foreground">
            Get in touch
          </p>
          <Heading as="h1" className="text-left">
            <Highlight>Let&apos;s talk!</Highlight> Tell us all{" "}
            <Highlight>about your project</Highlight>.
          </Heading>

          <p className="mb-8 leading-relaxed text-muted-foreground">
            Thank you for considering Gemprint for your inquiries about our
            services and products. Please utilize this form to reach out to us
            and discover more about what we offer.
          </p>

          <div className="mb-8 rounded-xl bg-muted p-6">
            <p className="font-medium text-foreground">
              If you have specific printing needs, we encourage you to provide
              all necessary details in your message to help us better understand
              your requirements.
            </p>
          </div>

          <p className="mb-10 leading-relaxed text-muted-foreground">
            Rest assured, we strive to respond promptly to all submissions
            through this form. Our standard response time is typically less than
            a day, often much quicker, ensuring you receive the assistance you
            need in a timely manner.
          </p>

          <div className="border-t pt-6">
            <h2 className="mb-4 text-xl font-bold text-foreground">
              Contact Us
            </h2>
            <address className="mb-4 not-italic text-muted-foreground">
              {ADDRESS}
            </address>
            <p className="mb-4 text-muted-foreground">
              {OPENING_HOURS_DISPLAY}
            </p>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <LuPhoneCall
                className="h-5 w-5 text-primary"
                aria-hidden="true"
              />
              <a
                className="text-lg font-medium text-foreground underline decoration-primary decoration-2 underline-offset-4"
                href={`tel:${PHONE_TEL}`}
              >
                {PHONE_DISPLAY}
              </a>
              <span className="text-muted-foreground">|</span>
              <a
                className="text-lg font-medium text-foreground underline decoration-primary decoration-2 underline-offset-4"
                href="tel:+16478338068"
              >
                +1 647 833 8068
              </a>
            </div>
            <a
              href={`mailto:${EMAIL}`}
              className="mt-4 flex items-center gap-2 text-base font-medium text-foreground underline decoration-primary decoration-2 underline-offset-4"
            >
              <LuMail className="h-5 w-5 text-primary" aria-hidden="true" />
              {EMAIL}
            </a>
          </div>
        </div>

        <div className="rounded-2xl border bg-card p-8 shadow-sm">
          <ContactForm />
        </div>
      </Container>
      <JsonLd id="schema-contact-us" data={CONTACT_US_LD_SCHEMA} />
    </Section>
  );
}
