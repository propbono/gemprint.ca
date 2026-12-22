import { Container } from "@/components/container";
import { Heading } from "@/components/heading";
import { JsonLd } from "@/components/json-ld";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { isStorefrontEnabled } from "@/lib/storefront";
import { FAQ_ITEMS, FAQ_LD_SCHEMA } from "@/utils/constants";
import { ogImageUrl } from "@/utils/ogImageUrl";

export async function generateMetadata() {
  const pageTitle = "Printing FAQs in Toronto";
  const title = `${pageTitle} | Gemprint`;
  const description =
    "Answers to common questions about ordering printing in Toronto & the GTA — artwork, payment, turnaround and delivery.";
  return {
    title: pageTitle,
    description,
    alternates: {
      canonical: "/faq",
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

export default function Faq() {
  if (!isStorefrontEnabled()) {
    return (
      <Container>
        <Heading as="h1" className="lg:text-center">
          Frequently Asked Questions
        </Heading>
        <Accordion type="multiple" className="mt-4">
          {FAQ_ITEMS.map(({ title, text }) => (
            <AccordionItem key={title} value={title} className="w-full">
              <AccordionTrigger className="p-4">{title}</AccordionTrigger>
              <AccordionContent className="px-8 py-4">{text}</AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
        <JsonLd id="schema-faq" data={FAQ_LD_SCHEMA} />
      </Container>
    );
  }

  return (
    <Container>
      <div className="mx-auto max-w-3xl">
        <p className="mb-2 font-mono text-sm text-muted-foreground">
          Gemprint support
        </p>
        <Heading as="h1">Frequently Asked Questions</Heading>
        <Accordion type="multiple" className="mt-6 flex flex-col gap-3">
          {FAQ_ITEMS.map(({ title, text }) => (
            <AccordionItem
              key={title}
              value={title}
              className="rounded-xl border bg-card"
            >
              <AccordionTrigger className="px-5">{title}</AccordionTrigger>
              <AccordionContent className="px-5 pb-5">{text}</AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </div>
      <JsonLd id="schema-faq" data={FAQ_LD_SCHEMA} />
    </Container>
  );
}
