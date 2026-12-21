import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Container } from "@/components/container";
import { Heading } from "@/components/heading";
import { LinkCard } from "@/components/link-card";
import { SectionHeader } from "@/components/section-header";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

const setStorefront = (enabled: boolean) => {
  process.env.STOREFRONT_ENABLED = enabled ? "true" : undefined;
};

afterEach(() => {
  process.env.STOREFRONT_ENABLED = undefined;
});

describe("shared primitives (rebuild-kit restyle gating)", () => {
  it("keeps the pre-storefront heading when the flag is off", () => {
    setStorefront(false);
    render(<Heading as="h1">Experts in Print</Heading>);
    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading.className).toContain("text-center");
    expect(heading.className).toContain("lg:text-left");
    expect(heading.className).not.toContain("tracking-tight");
  });

  it("renders headings in the rebuild language when the flag is on", () => {
    setStorefront(true);
    render(<Heading as="h1">Experts in Print</Heading>);
    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading.className).toContain("tracking-tight");
    expect(heading.className).not.toContain("text-center");
    expect(heading.className).not.toContain("lg:text-left");
  });

  it("keeps the pre-storefront SectionHeader arrow when the flag is off", () => {
    setStorefront(false);
    const { container } = render(
      <SectionHeader>
        <Heading as="h2">Features</Heading>
      </SectionHeader>
    );
    expect(container.querySelector("svg")).toBeTruthy();
  });

  it("drops the SectionHeader arrow when the flag is on", () => {
    setStorefront(true);
    const { container } = render(
      <SectionHeader>
        <Heading as="h2">Features</Heading>
      </SectionHeader>
    );
    expect(container.querySelector("svg")).toBeNull();
  });

  it("renders LinkCard with the rebuild surface when the flag is on", () => {
    setStorefront(true);
    const { container } = render(
      <LinkCard
        card={{
          title: "Printing Services",
          description: "A wide range of print services.",
          icon: <span data-testid="icon" />,
          to: "/print-products",
        }}
      />
    );
    const link = container.querySelector("a");
    expect(link?.className).toContain("rounded-xl");
    expect(link?.className).toContain("bg-card");
  });

  it("renders Container from the shared max-width/padding tokens", () => {
    setStorefront(false);
    const { container } = render(
      <Container>
        <p>content</p>
      </Container>
    );
    const element = container.firstElementChild as HTMLElement;
    expect(element.className).toContain("max-w-[var(--container-max)]");
    expect(element.className).toContain("px-[var(--container-px)]");
  });

  it("renders Card with the rebuild shadow when the flag is on", () => {
    setStorefront(true);
    const { container } = render(<Card>body</Card>);
    expect(container.firstElementChild?.className).toContain("shadow-sm");
  });

  it("keeps the pre-storefront Card shadow when the flag is off", () => {
    setStorefront(false);
    const { container } = render(<Card>body</Card>);
    expect(container.firstElementChild?.className).toContain("shadow");
    expect(container.firstElementChild?.className).not.toContain("shadow-sm");
  });

  it("renders the primary Button with pre-storefront base classes and rebuild markers", () => {
    setStorefront(false);
    render(<Button>Send Message</Button>);
    const button = screen.getByRole("button", { name: "Send Message" });
    expect(button.className).toContain("rounded-md");
    expect(button.className).not.toContain("rounded-lg");
    expect(button.className).toContain("gp-button");
    expect(button.className).toContain("btn-primary");
  });

  it("renders Input on the pre-storefront grey surface with the rebuild marker", () => {
    setStorefront(false);
    render(<Input aria-label="Email" />);
    const input = screen.getByRole("textbox", { name: "Email" });
    expect(input.className).toContain("bg-gray-200");
    expect(input.className).not.toContain("bg-muted");
    expect(input.className).toContain("gp-input");
  });

  it("renders Textarea with the pre-storefront surface and the rebuild marker", () => {
    setStorefront(false);
    render(<Textarea aria-label="Message" />);
    const textarea = screen.getByRole("textbox", { name: "Message" });
    expect(textarea.className).toContain("bg-gray-200");
    expect(textarea.className).toContain("gp-textarea");
  });

  it("renders Checkbox with the pre-storefront radius and the rebuild marker", () => {
    setStorefront(false);
    render(<Checkbox aria-label="Send a copy" />);
    const checkbox = screen.getByRole("checkbox", { name: "Send a copy" });
    const classes = checkbox.className.split(/\s+/);
    expect(classes).toContain("rounded-sm");
    expect(classes).not.toContain("rounded");
    expect(checkbox.className).toContain("gp-checkbox");
  });

  it("scopes the client-primitive rebuild styles under .rebuild in globals.css", () => {
    const css = readFileSync(
      join(process.cwd(), "src/app/globals.css"),
      "utf8"
    );
    expect(css).toContain(".rebuild .gp-button");
    expect(css).toContain(".rebuild .gp-input");
    expect(css).toContain(".rebuild .gp-textarea");
    expect(css).toContain(".rebuild .gp-checkbox");
    expect(css).toContain(".rebuild .gp-accordion-trigger");
    expect(css).toContain(".rebuild .gp-accordion-content");
  });
});
