import { Container } from "@/components/container";
import { Heading } from "@/components/heading";
import { JsonLd } from "@/components/json-ld";
import { Section } from "@/components/section";
import { SectionHeader } from "@/components/section-header";
import { cn } from "@/utils/cn";
import type { CustomerTestimonialProps, Testimonial } from "./types";

export const CustomerTestimonials = ({
  testimonials,
  defaultColumns = 2,
}: CustomerTestimonialProps) => {
  const reviews: Testimonial[] = testimonials.slice(0, defaultColumns);

  // No ratingValue: these testimonials are not tied to a rating, so emitting a
  // hardcoded 5-star rating would be an inauthentic review signal.
  const TESTIMONIAL_LD_SCHEMA = {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: "Gemprint",
    review: reviews.map((testimonial) => ({
      "@type": "Review",
      author: {
        "@type": "Person",
        name: testimonial.name,
      },
      reviewBody: testimonial.text,
    })),
  };

  return (
    <Section className="bg-muted">
      <Container className="grid items-center gap-4 lg:py-6">
        <SectionHeader>
          <Heading as="h2">Customer Testimonials</Heading>
          <Heading as="p">
            Don&apos;t just take our word for it. Here&apos;s what our customers
            have to say about us.
          </Heading>
        </SectionHeader>
        <div
          className={cn(
            "mx-auto grid w-full max-w-5xl items-start gap-6 grid-cols-1 md:gap-8",
            {
              "sm:grid-cols-2": defaultColumns === 2,
              "sm:grid-cols-3": defaultColumns === 3,
            }
          )}
        >
          {reviews.map((testimonial) => (
            <div key={testimonial.name} className="flex flex-col gap-2">
              <div className="flex-1 rounded-xl border bg-card p-6">
                <p>{testimonial.text}</p>
              </div>
              <div className="text-sm text-muted-foreground">
                {testimonial.role
                  ? `— ${testimonial.name}, ${testimonial.role}`
                  : `— ${testimonial.name}`}
              </div>
            </div>
          ))}
        </div>
      </Container>
      <JsonLd id="schema-customer-testimonials" data={TESTIMONIAL_LD_SCHEMA} />
    </Section>
  );
};
