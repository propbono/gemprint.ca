import { Container } from "@/components/container";
import { Heading } from "@/components/heading";
import { EMAIL, PHONE_TEL } from "@/utils/constants";
import { ogImageUrl } from "@/utils/ogImageUrl";

export const RETURN_POLICY_LAST_UPDATED = "December 25, 2026";

export const RETURN_POLICY_SECTIONS = [
  {
    id: "made-to-order",
    number: 1,
    title: "Custom-printed products are made to order",
    body: "Every Gemprint order is custom printed to your specifications after your artwork is reviewed. Because each order is produced specifically for you, we do not accept returns or exchanges for change of mind, ordering mistakes, or buyer's remorse once production has started.",
  },
  {
    id: "cancelling-before-production",
    number: 2,
    title: "Cancelling before production",
    body: "You may cancel your order for a full refund at any time before production begins (for example, before you approve the final proof or before printing starts). Email orders@gemprint.ca with your order number as soon as possible. Approved refunds are issued to the original payment method; your bank typically posts them within 5–10 business days.",
  },
  {
    id: "damaged-defective-incorrect",
    number: 3,
    title: "Damaged, defective, or incorrect orders",
    body: "Please inspect your order at pickup or delivery. If your order arrives damaged, has a printing defect, is missing items, or does not match your approved proof, email orders@gemprint.ca within 7 days of pickup or delivery with your order number and clear photos. Once we confirm the issue, we will reprint the affected items at no charge or refund the affected items — our choice — and we cover return shipping if we ask you to send the items back. Claims made after 7 days may not be accepted.",
  },
  {
    id: "design-service",
    number: 4,
    title: "Design service",
    body: "If you purchased our design service, the design fee is refundable only if you cancel before design work begins. Once design work has started, the design fee is non-refundable. If the order is cancelled before production and after design work has begun, the design fee is kept and any remaining amount is refunded.",
  },
  {
    id: "print-tolerances",
    number: 5,
    title: "Print tolerances",
    body: "Slight colour variation between screens, digital proofs, and printed pieces, as well as minor differences in cutting or finishing, are normal in printing and are not defects. We aim to match your approved proof as closely as the printing process allows.",
  },
  {
    id: "consumer-rights",
    number: 6,
    title: "Consumer rights",
    body: "Nothing in this policy limits any rights you have under applicable consumer protection laws.",
  },
  {
    id: "contact",
    number: 7,
    title: "Contact us",
    body: "Gemprint, 315-2 Lambertlodge Ave., Toronto, ON M6G 3Y9 · orders@gemprint.ca · 416-666-1676.",
  },
] as const;

export async function generateMetadata() {
  const pageTitle = "Return & Refund Policy";
  const title = `${pageTitle} | Gemprint`;
  const description =
    "Gemprint's return and refund policy for custom-printed orders — cancel before production, report damaged or defective orders within 7 days, and design service refunds.";
  return {
    title: pageTitle,
    description,
    alternates: {
      canonical: "/return-refund-policy",
    },
    robots: {
      index: true,
      follow: true,
    },
    openGraph: {
      title,
      description,
      url: "https://gemprint.ca/return-refund-policy",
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

export default function ReturnRefundPolicy() {
  return (
    <Container>
      <div className="mx-auto max-w-3xl">
        <p className="mb-2 font-mono text-sm text-muted-foreground">
          Gemprint policies
        </p>
        <Heading as="h1">Return &amp; Refund Policy</Heading>
        <p className="mb-8 text-sm text-muted-foreground">
          Last updated: {RETURN_POLICY_LAST_UPDATED}
        </p>

        <div className="flex flex-col gap-6">
          {RETURN_POLICY_SECTIONS.map((section) => (
            <section key={section.id} aria-labelledby={section.id}>
              <Heading as="h2" className="mb-2 text-xl sm:text-2xl">
                <span id={section.id}>
                  {section.number}. {section.title}
                </span>
              </Heading>
              {section.id === "contact" ? (
                <p className="leading-relaxed text-muted-foreground">
                  Gemprint, 315-2 Lambertlodge Ave., Toronto, ON M6G 3Y9 ·{" "}
                  <a
                    className="underline underline-offset-4 hover:text-foreground"
                    href={`mailto:${EMAIL}`}
                  >
                    {EMAIL}
                  </a>{" "}
                  ·{" "}
                  <a
                    className="underline underline-offset-4 hover:text-foreground"
                    href={`tel:${PHONE_TEL}`}
                  >
                    416-666-1676
                  </a>
                  .
                </p>
              ) : (
                <p className="leading-relaxed text-muted-foreground">
                  {section.body}
                </p>
              )}
            </section>
          ))}
        </div>
      </div>
    </Container>
  );
}
