import { CustomerTestimonials } from "@/components/customer-testimonials";
import { Heading } from "@/components/heading";
import { JsonLd } from "@/components/json-ld";
import {
  ADDRESS,
  DEFAULT_LD_SCHEMA,
  FOOTER_LINKS,
  PHONE_DISPLAY,
  TESTIMONIALS,
} from "@/utils/constants";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

describe("JsonLd", () => {
  it("renders a static application/ld+json script in the markup", () => {
    const { container } = render(
      <JsonLd id="schema-test" data={DEFAULT_LD_SCHEMA} />
    );
    const script = container.querySelector(
      'script#schema-test[type="application/ld+json"]'
    );
    expect(script).toBeTruthy();
    expect(JSON.parse(script?.innerHTML ?? "{}")).toMatchObject({
      "@type": "Organization",
      name: "Gemprint",
    });
  });

  it("escapes angle brackets inside the JSON payload", () => {
    const { container } = render(
      <JsonLd id="schema-escape" data={{ name: "</script><b>x" }} />
    );
    const script = container.querySelector("script#schema-escape");
    expect(script?.innerHTML).not.toContain("</script>");
    expect(JSON.parse(script?.innerHTML ?? "{}").name).toBe("</script><b>x");
  });

  it("does not emit review rich-result markup for customer testimonials", () => {
    expect(JSON.stringify(DEFAULT_LD_SCHEMA)).not.toContain("ratingValue");
    const { container } = render(
      <CustomerTestimonials testimonials={TESTIMONIALS} defaultColumns={2} />
    );
    expect(
      container.querySelector("script#schema-customer-testimonials")
    ).toBeNull();
    const ldScripts = Array.from(
      container.querySelectorAll('script[type="application/ld+json"]')
    );
    for (const script of ldScripts) {
      const json = script.innerHTML;
      expect(json).not.toContain('"Review"');
      expect(json).not.toContain("reviewBody");
      expect(json).not.toContain("aggregateRating");
    }
    // The visible testimonials still render unchanged.
    expect(container.textContent).toContain("Customer Testimonials");
    for (const testimonial of TESTIMONIALS.slice(0, 2)) {
      expect(container.textContent).toContain(testimonial.text);
      expect(container.textContent).toContain(testimonial.name);
    }
  });
});

describe("Heading", () => {
  it('renders as="p" as a paragraph, not a heading', () => {
    const { container } = render(<Heading as="p">Subtitle copy</Heading>);
    expect(container.querySelector("p")).toBeTruthy();
    expect(container.querySelector("h1,h2,h3,h4,h5,h6")).toBeNull();
  });
});

describe("constants", () => {
  it("exposes a visible NAP address and phone", () => {
    expect(ADDRESS).toBe("315-2 Lambertlodge Ave, Toronto, ON M6G 3Y9");
    expect(PHONE_DISPLAY).toBe("+1-416-666-1676");
  });

  it("keeps the verified social profile URLs", () => {
    const hrefs = FOOTER_LINKS.map((link) => link.href);
    expect(hrefs).toContain("https://www.linkedin.com/company/gemprint");
    expect(hrefs).toContain("https://www.facebook.com/GemprintGTA");
  });
});
