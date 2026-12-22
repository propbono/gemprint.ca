import { ProductDetails } from "@/components/product-details";
import type { StorefrontOptionGroup } from "@/lib/storefront";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";

const optionGroups: StorefrontOptionGroup[] = [
  {
    group: "qty",
    values: [{ optionId: 1, value: "250" }],
  },
  {
    group: "Stock",
    label: "Sides",
    values: [{ optionId: 7, value: "16PT Printed 1 Side (4/0)" }],
  },
  {
    group: "size",
    label: "Size",
    values: [{ optionId: 4, value: "3.5 x 2" }],
  },
  {
    group: "Turnaround",
    label: "Turnaround",
    values: [{ optionId: 21, value: "2 - 3 Business Days" }],
  },
  {
    group: "Coating",
    label: "Coating",
    values: [{ optionId: 30, value: "Matte Lamination 2 Sided" }],
  },
];

const faqs = [
  { title: "What is bleed?", text: "Extend artwork past the trim edge." },
  { title: "Can I pick up?", text: "Yes, free Toronto pickup." },
];

it("shows the overview, specifications in step order and the FAQ", () => {
  render(
    <ProductDetails
      productName="Business Cards 14pt + AQ"
      description="Premium 14pt cards."
      optionGroups={optionGroups}
      faqs={faqs}
    />
  );

  expect(screen.getByText("Premium 14pt cards.")).toBeInTheDocument();
  expect(screen.getByText("Questions, answered")).toBeInTheDocument();
  expect(screen.getByText("What is bleed?")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("tab", { name: "Specifications" }));
  const labels = Array.from(document.querySelectorAll("dt")).map(
    (node) => node.textContent
  );
  expect(labels).toEqual(["Size", "Coating", "Printed sides", "Turnaround"]);
  expect(screen.queryByText("250")).toBeNull();
});

it("switches to the file setup tab", () => {
  render(
    <ProductDetails
      productName="Flyers"
      description={null}
      optionGroups={[]}
      faqs={[]}
    />
  );

  fireEvent.click(screen.getByRole("tab", { name: "File setup" }));
  expect(screen.getByText("Bleed")).toBeInTheDocument();
  expect(screen.getByText("Safe zone")).toBeInTheDocument();
  expect(screen.getByText("Resolution")).toBeInTheDocument();
  expect(screen.getByText("Colour")).toBeInTheDocument();
});
