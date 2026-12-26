import ReturnRefundPolicy, {
  RETURN_POLICY_LAST_UPDATED,
  generateMetadata,
} from "@/app/(public)/return-refund-policy/page";
import { Footer } from "@/components/footer";
import { FOOTER_LINKS } from "@/utils/constants";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("posthog-js", () => ({
  default: { capture: vi.fn() },
}));

describe("Return & Refund Policy page", () => {
  it("renders the approved policy with accessible headings and key terms", () => {
    const { container } = render(<ReturnRefundPolicy />);

    expect(
      screen.getByRole("heading", { level: 1, name: "Return & Refund Policy" })
    ).toBeInTheDocument();
    expect(
      screen.getByText("Last updated: December 25, 2026")
    ).toBeInTheDocument();
    expect(RETURN_POLICY_LAST_UPDATED).toBe("December 25, 2026");

    const sectionHeadings = screen.getAllByRole("heading", { level: 2 });
    expect(sectionHeadings).toHaveLength(7);
    expect(sectionHeadings[0]).toHaveTextContent(
      "1. Custom-printed products are made to order"
    );
    expect(sectionHeadings[2]).toHaveTextContent(
      "3. Damaged, defective, or incorrect orders"
    );

    const text = container.textContent ?? "";
    expect(text).toContain("before production begins");
    expect(text).toContain("within 7 days of pickup or delivery");
    expect(text).toContain("Claims made after 7 days may not be accepted.");
    expect(text).toContain("the design fee is non-refundable");
    expect(text).toContain("within 5–10 business days");
    expect(text).toContain("orders@gemprint.ca");
    expect(text).toContain("416-666-1676");
    expect(text).toContain("315-2 Lambertlodge Ave., Toronto, ON M6G 3Y9");
    expect(text).toContain(
      "Nothing in this policy limits any rights you have under applicable consumer protection laws."
    );

    // The approved wording has no overruns/underruns tolerance clause.
    expect(text).not.toMatch(/overrun|underrun/i);
    expect(text).not.toMatch(/5\s*%/);
  });

  it("emits indexable metadata with the policy canonical URL", async () => {
    const metadata = await generateMetadata();
    expect(metadata.title).toBe("Return & Refund Policy");
    expect(String(metadata.description ?? "").length).toBeGreaterThan(0);
    expect(metadata.alternates?.canonical).toBe("/return-refund-policy");
    expect(metadata.robots).toMatchObject({ index: true, follow: true });
  });
});

describe("Footer return policy link", () => {
  it("links to the policy page and keeps social links external", () => {
    const { container } = render(<Footer links={FOOTER_LINKS} />);

    const policyLink = within(container).getByRole("link", {
      name: "Return & Refund Policy",
    });
    expect(policyLink).toHaveAttribute("href", "/return-refund-policy");
    expect(policyLink).not.toHaveAttribute("target");

    const facebookLink = within(container).getByRole("link", {
      name: "Facebook",
    });
    expect(facebookLink).toHaveAttribute("target", "_blank");
  });
});
