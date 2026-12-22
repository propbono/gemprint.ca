import { ContactForm } from "@/components/contact-form";
import { Container } from "@/components/container";
import { Heading } from "@/components/heading";
import { JsonLd } from "@/components/json-ld";
import { Section } from "@/components/section";
import { Card, CardContent } from "@/components/ui/card";
import { isStorefrontEnabled } from "@/lib/storefront";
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
  if (!isStorefrontEnabled()) {
    return (
      <Section className="bg-gradient-to-b from-slate-50 to-slate-100">
        <Container className="grid md:grid-cols-2 gap-8 max-w-6xl">
          <div className="bg-slate-900 text-white p-8 rounded-2xl shadow-lg relative overflow-hidden">
            <div className="absolute top-0 right-0 w-64 h-64 bg-cyan-500/10 rounded-full -mr-32 -mt-32" />
            <div className="absolute bottom-0 left-0 w-64 h-64 bg-cyan-500/10 rounded-full -ml-32 -mb-32" />

            <div className="relative z-10">
              <Heading as="h1" className="text-left text-primary-foreground">
                <span className="text-cyan-300">Let&apos;s talk!</span> Tell us
                all <u>about your project</u>.
              </Heading>

              <p className="text-slate-300 mb-8">
                Thank you for considering Gemprint for your inquiries about our
                services and products. Please utilize this form to reach out to
                us and discover more about what we offer.
              </p>

              <div className="bg-slate-800/50 p-6 rounded-xl mb-8">
                <p className="font-medium mb-4">
                  If you have specific printing needs, we encourage you to
                  provide all necessary details in your message to help us
                  better understand your requirements.
                </p>
              </div>

              <p className="text-slate-300 mb-10">
                Rest assured, we strive to respond promptly to all submissions
                through this form. Our standard response time is typically less
                than a day, often much quicker, ensuring you receive the
                assistance you need in a timely manner.
              </p>

              <div className="pt-6 border-t border-slate-700">
                <h2 className="text-xl font-semibold mb-4">Contact Us</h2>
                <address className="mb-4 not-italic text-slate-300">
                  {ADDRESS}
                </address>
                <p className="mb-4 text-slate-300">{OPENING_HOURS_DISPLAY}</p>
                <div className="flex flex-wrap items-center gap-3 text-cyan-300">
                  <LuPhoneCall className="h-5 w-5" aria-hidden="true" />
                  <a
                    className="text-lg font-medium hover:underline"
                    href={`tel:${PHONE_TEL}`}
                  >
                    {PHONE_DISPLAY}
                  </a>
                  <span className="text-primary-foreground">|</span>
                  <a
                    className="text-lg font-medium hover:underline"
                    href="tel:+16478338068"
                  >
                    +1 647 833 8068
                  </a>
                </div>
              </div>
            </div>
          </div>

          <Card className="shadow-lg border-0">
            <CardContent className="p-8">
              <ContactForm />
            </CardContent>
          </Card>
        </Container>
        <JsonLd id="schema-contact-us" data={CONTACT_US_LD_SCHEMA} />
      </Section>
    );
  }

  return (
    <Section className="bg-muted/60">
      <Container className="grid gap-8 lg:grid-cols-2">
        <div className="rounded-2xl border bg-card p-8 shadow-sm">
          <p className="mb-2 font-mono text-sm text-muted-foreground">
            Get in touch
          </p>
          <Heading as="h1" className="text-left">
            <span className="text-primary">Let&apos;s talk!</span> Tell us all{" "}
            <u className="decoration-primary decoration-2 underline-offset-4">
              about your project
            </u>
            .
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
