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
import { describe, expect, it } from "vitest";

describe("shared primitives (rebuild-kit restyle, always on)", () => {
  it("renders headings in the rebuild language", () => {
    render(<Heading as="h1">Experts in Print</Heading>);
    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading.className).toContain("tracking-tight");
    expect(heading.className).not.toContain("text-center");
    expect(heading.className).not.toContain("lg:text-left");
  });

  it("drops the SectionHeader arrow", () => {
    const { container } = render(
      <SectionHeader>
        <Heading as="h2">Features</Heading>
      </SectionHeader>
    );
    expect(container.querySelector("svg")).toBeNull();
  });

  it("renders LinkCard with the rebuild surface", () => {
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
    const { container } = render(
      <Container>
        <p>content</p>
      </Container>
    );
    const element = container.firstElementChild as HTMLElement;
    expect(element.className).toContain("max-w-[var(--container-max)]");
    expect(element.className).toContain("px-[var(--container-px)]");
  });

  it("renders Card with the rebuild shadow", () => {
    const { container } = render(<Card>body</Card>);
    expect(container.firstElementChild?.className).toContain("shadow-sm");
  });

  it("renders the primary Button with the rebuild surface", () => {
    render(<Button>Send Message</Button>);
    const button = screen.getByRole("button", { name: "Send Message" });
    expect(button.className).toContain("rounded-lg");
    expect(button.className).toContain("text-primary-foreground");
    expect(button.className).toContain("shadow-sm");
  });

  it("renders Input on the rebuild grey surface", () => {
    render(<Input aria-label="Email" />);
    const input = screen.getByRole("textbox", { name: "Email" });
    expect(input.className).toContain("bg-muted");
    expect(input.className).toContain("rounded-lg");
    expect(input.className).not.toContain("bg-gray-200");
  });

  it("renders Textarea with the rebuild surface", () => {
    render(<Textarea aria-label="Message" />);
    const textarea = screen.getByRole("textbox", { name: "Message" });
    expect(textarea.className).toContain("bg-muted");
    expect(textarea.className).toContain("rounded-lg");
  });

  it("renders Checkbox with the rebuild radius", () => {
    render(<Checkbox aria-label="Send a copy" />);
    const checkbox = screen.getByRole("checkbox", { name: "Send a copy" });
    const classes = checkbox.className.split(/\s+/);
    expect(classes).toContain("rounded");
    expect(classes).not.toContain("rounded-sm");
  });
});
