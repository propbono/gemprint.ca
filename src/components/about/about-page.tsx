import { Button } from "@/components/ui/button";
import { TESTIMONIALS } from "@/utils/constants";
import { StorefrontLink } from "@/components/storefront-link";
import { responsiveImage } from "@/lib/responsive-image";
import {
  LuArrowRight,
  LuCheck,
  LuHeartHandshake,
  LuLeaf,
  LuLightbulb,
  LuMapPin,
  LuMedal,
} from "react-icons/lu";

/**
 * Rebuild-kit v3 about page: hero (eyebrow, H1, intro, CTAs, trust line) with
 * the kit's business-card collage → "The Gemprint approach" band → "Our Core
 * Values." cards → "Customer Testimonials" (our real testimonials mapped onto
 * the kit's quote cards) → dark "Let's make something worth keeping." CTA band.
 *
 * Copy (values, approach, CTA) comes from the kit; testimonials come from the
 * existing repo constants (never invented).
 */

const CORE_VALUES = [
  {
    icon: LuMedal,
    title: "Excellence",
    description:
      "We strive for excellence in every project, no matter the size or complexity.",
  },
  {
    icon: LuHeartHandshake,
    title: "Collaboration",
    description:
      "We work closely with our clients to understand their vision and bring it to life.",
  },
  {
    icon: LuLightbulb,
    title: "Innovation",
    description:
      "We constantly explore new technologies and techniques to stay ahead of industry trends.",
  },
  {
    icon: LuLeaf,
    title: "Sustainability",
    description:
      "We're committed to environmentally responsible printing practices and materials.",
  },
];

const testimonials = TESTIMONIALS.map((testimonial) => ({
  quote: testimonial.text,
  attribution: testimonial.role
    ? `${testimonial.name}, ${testimonial.role}`
    : testimonial.name,
}));

export function AboutPage() {
  return (
    <>
      <section className="mx-auto grid max-w-7xl gap-8 px-4 py-8 md:px-6 md:py-14 lg:grid-cols-[0.92fr_1.08fr] lg:items-center lg:gap-12">
        <div className="flex flex-col items-start gap-6 py-2">
          <p className="font-mono text-xs font-bold uppercase tracking-[0.16em] text-muted-foreground">
            A Toronto print shop
          </p>
          <h1 className="max-w-2xl text-balance text-4xl font-bold leading-[1.08] tracking-tight sm:text-5xl lg:text-6xl">
            Good print starts with getting the details right.
          </h1>
          <p className="max-w-xl text-pretty text-lg leading-relaxed text-muted-foreground">
            Gemprint helps people and businesses turn their ideas into print
            they are proud to put into the world — from the first file check to
            the finished order.
          </p>
          <div className="flex flex-wrap gap-3">
            <Button asChild className="h-11 gap-2 font-bold">
              <StorefrontLink href="/print-products">
                Explore print products{" "}
                <LuArrowRight className="size-4" aria-hidden="true" />
              </StorefrontLink>
            </Button>
            <Button asChild variant="outline" className="h-11">
              <StorefrontLink href="/contact-us">
                Talk to our team
              </StorefrontLink>
            </Button>
          </div>
          <ul
            className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-muted-foreground"
            aria-label="Gemprint service highlights"
          >
            <li className="flex items-center gap-2">
              <LuCheck className="size-4 text-foreground" aria-hidden="true" />
              Artwork checked by a person
            </li>
            <li className="flex items-center gap-2">
              <LuMapPin className="size-4 text-foreground" aria-hidden="true" />
              Local Toronto pickup
            </li>
          </ul>
        </div>
        <div className="grid grid-cols-[1.15fr_0.85fr] items-center gap-3 sm:gap-4">
          <figure className="relative aspect-[4/5] overflow-hidden rounded-2xl bg-muted">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/images/products/business-cards-flatlay.webp"
              srcSet={
                responsiveImage("/images/products/business-cards-flatlay.webp")
                  .srcSet
              }
              sizes="(min-width: 1024px) 360px, 58vw"
              alt="Printed business cards arranged to show their front and back designs"
              width={1024}
              height={1280}
              fetchPriority="high"
              className="absolute inset-0 h-full w-full object-cover"
            />
          </figure>
          <div className="flex flex-col gap-3 sm:gap-4">
            <figure className="relative aspect-square overflow-hidden rounded-2xl bg-muted">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/images/products/business-cards-detail.webp"
                srcSet={
                  responsiveImage(
                    "/images/products/business-cards-detail.webp"
                  ).srcSet
                }
                sizes="(min-width: 1024px) 260px, 42vw"
                alt="Close-up detail of a thick, finished business card"
                width={1024}
                height={1024}
                loading="lazy"
                decoding="async"
                className="absolute inset-0 h-full w-full object-cover"
              />
            </figure>
            <div className="rounded-2xl bg-primary p-4 text-primary-foreground sm:p-6">
              <p className="font-mono text-xs font-bold uppercase tracking-[0.12em]">
                From file to finished print
              </p>
              <p className="mt-2 text-xl font-bold leading-tight sm:text-2xl">
                Thoughtful at every step.
              </p>
            </div>
          </div>
        </div>
      </section>

      <section className="border-y bg-muted">
        <div className="mx-auto grid max-w-7xl gap-8 px-4 py-12 md:px-6 md:py-16 lg:grid-cols-[0.8fr_1.2fr] lg:gap-16">
          <div className="flex flex-col gap-3">
            <p className="font-mono text-xs font-bold uppercase tracking-[0.16em] text-muted-foreground">
              The Gemprint approach
            </p>
            <h2 className="text-balance text-3xl font-bold tracking-tight sm:text-4xl">
              Helpful people. Clear choices. Print made with care.
            </h2>
          </div>
          <div className="flex flex-col gap-4 text-base leading-relaxed text-muted-foreground">
            <p>
              Ordering print should feel straightforward. Choose a format,
              compare the options that matter, and get a clear price before you
              commit.
            </p>
            <p>
              Then our team checks the artwork and sends a proof for approval.
              It is a practical process built around the details that help your
              finished print look its best.
            </p>
          </div>
        </div>
      </section>

      <section
        aria-labelledby="values-title"
        className="mx-auto flex max-w-7xl flex-col gap-7 px-4 py-12 md:px-6 md:py-16"
      >
        <div className="flex max-w-2xl flex-col gap-3">
          <p className="font-mono text-xs font-bold uppercase tracking-[0.16em] text-muted-foreground">
            What guides us
          </p>
          <h2
            id="values-title"
            className="text-balance text-3xl font-bold tracking-tight sm:text-4xl"
          >
            Our Core Values.
          </h2>
          <p className="leading-relaxed text-muted-foreground">
            The principles that guide everything we do at Gemprint, from client
            interactions to production processes.
          </p>
        </div>
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {CORE_VALUES.map(({ icon: Icon, title, description }) => (
            <li
              key={title}
              className="flex flex-col gap-4 rounded-xl border bg-card p-5 sm:p-6"
            >
              <span className="flex size-10 items-center justify-center rounded-full bg-muted">
                <Icon className="size-5" aria-hidden="true" />
              </span>
              <div className="flex flex-col gap-2">
                <h3 className="text-lg font-bold">{title}</h3>
                <p className="text-sm leading-relaxed text-muted-foreground">
                  {description}
                </p>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="testimonials-title" className="bg-muted">
        <div className="mx-auto flex max-w-7xl flex-col gap-7 px-4 py-12 md:px-6 md:py-16">
          <div className="flex max-w-2xl flex-col gap-3">
            <p className="font-mono text-xs font-bold uppercase tracking-[0.16em] text-muted-foreground">
              Kind words from our customers
            </p>
            <h2
              id="testimonials-title"
              className="text-balance text-3xl font-bold tracking-tight sm:text-4xl"
            >
              Customer Testimonials
            </h2>
            <p className="leading-relaxed text-muted-foreground">
              Don&apos;t just take our word for it. Here&apos;s what our
              customers have to say about us.
            </p>
          </div>
          <ul className="grid gap-4 lg:grid-cols-3">
            {testimonials.map(({ quote, attribution }) => (
              <li
                key={attribution}
                className="flex flex-col justify-between gap-6 rounded-xl bg-card p-5 ring-1 ring-border sm:p-6"
              >
                <blockquote className="text-base leading-relaxed">
                  &ldquo;{quote}&rdquo;
                </blockquote>
                <p className="border-t pt-4 text-sm font-semibold text-muted-foreground">
                  — {attribution}
                </p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-4 py-12 md:px-6 md:py-16">
        <div className="flex flex-col items-start justify-between gap-6 rounded-2xl bg-foreground p-6 text-background sm:p-10 md:flex-row md:items-center">
          <div className="flex max-w-2xl flex-col gap-2">
            <p className="font-mono text-xs font-bold uppercase tracking-[0.16em] text-background/70">
              Ready when you are
            </p>
            <h2 className="text-balance text-2xl font-bold tracking-tight sm:text-3xl">
              Let&rsquo;s make something worth keeping.
            </h2>
            <p className="leading-relaxed text-background/75">
              Find the right format, configure your order and get your project
              moving.
            </p>
          </div>
          <Button asChild className="h-11 shrink-0 gap-2 font-bold">
            <StorefrontLink href="/print-products">
              Browse print products{" "}
              <LuArrowRight className="size-4" aria-hidden="true" />
            </StorefrontLink>
          </Button>
        </div>
      </section>
    </>
  );
}
