import { LinkCard } from "@/components/link-card";
import { Container } from "@/components/container";
import { Heading } from "@/components/heading";
import { SectionHeader } from "@/components/section-header";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

describe("shared primitives (rebuild-kit restyle)", () => {
  it("renders the primary Button with the rebuild radius and marker class", () => {
    render(<Button>Send Message</Button>);
    const button = screen.getByRole("button", { name: "Send Message" });
    expect(button.className).toContain("rounded-lg");
    expect(button.className).toContain("bg-primary");
    // Marker class lets `.rebuild .btn-primary` flip the label to white.
    expect(button.className).toContain("btn-primary");
  });

  it("renders Input on the muted token surface instead of a hardcoded grey", () => {
    render(<Input aria-label="Email" />);
    const input = screen.getByRole("textbox", { name: "Email" });
    expect(input.className).toContain("rounded-lg");
    expect(input.className).toContain("bg-muted");
    expect(input.className).not.toContain("bg-gray-200");
  });

  it("renders Textarea with the same token surface and fixed class typo", () => {
    render(<Textarea aria-label="Message" />);
    const textarea = screen.getByRole("textbox", { name: "Message" });
    expect(textarea.className).toContain("rounded-lg");
    expect(textarea.className).toContain("bg-muted");
    expect(textarea.className).toContain("appearance-none");
    expect(textarea.className).not.toContain("appearance-nonetext-sm");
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

  it("renders headings left-aligned in press ink with tight tracking", () => {
    render(<Heading as="h1">Experts in Print</Heading>);
    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading.className).toContain("text-foreground");
    expect(heading.className).toContain("tracking-tight");
  });

  it("renders SectionHeader without the old arrow icon flourish", () => {
    const { container } = render(
      <SectionHeader>
        <Heading as="h2">Features</Heading>
      </SectionHeader>
    );
    const header = container.firstElementChild as HTMLElement;
    expect(header.className).toContain("items-start");
    expect(header.className).toContain("text-left");
    expect(header.querySelector("svg")).toBeNull();
  });

  it("renders Card and LinkCard on the rebuild light-paper surface", () => {
    const { container: cardContainer } = render(<Card>body</Card>);
    expect(cardContainer.firstElementChild?.className).toContain("rounded-xl");

    const { container: linkContainer } = render(
      <LinkCard
        card={{
          title: "Printing Services",
          description: "A wide range of print services.",
          icon: <span data-testid="icon" />,
          to: "/print-products",
        }}
      />
    );
    const link = linkContainer.querySelector("a");
    expect(link?.className).toContain("rounded-xl");
    expect(link?.className).toContain("bg-card");
  });

  it("renders Checkbox with the slightly-rounder radius", () => {
    render(<Checkbox aria-label="Send a copy" />);
    const checkbox = screen.getByRole("checkbox", { name: "Send a copy" });
    expect(checkbox.className).toContain("rounded");
    expect(checkbox.className).not.toContain("rounded-sm");
  });
});
