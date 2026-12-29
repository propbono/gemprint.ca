import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  sendContactEmail: vi.fn(async (_data: unknown) => ({
    error: null as string | null,
    success: true,
  })),
  captureEvent: vi.fn(),
}));

vi.mock("@/actions/contact", () => ({
  sendContactEmail: mocks.sendContactEmail,
}));

vi.mock("@/lib/capture", () => ({
  captureEvent: mocks.captureEvent,
}));

import { buildContactFormEmailHtml } from "@/lib/emails/templates/contact-form";
import { ContactForm } from "./index";
import { formSchema } from "@/lib/contact-schema";
import { INQUIRY_TYPES, REFERRAL_SOURCES } from "./types";

const VALID_FORM_VALUES = {
  firstName: "Jane",
  lastName: "Doe",
  email: "jane@example.com",
  phone: "416-555-1234",
  inquiryType: "Flyers",
  referralSource: "Google search",
  message: "I need 500 flyers for a launch event.",
  sendCopy: false,
  requiredInformation: "",
};

function fillRequiredFields() {
  fireEvent.change(screen.getByLabelText(/First Name/), {
    target: { value: "Jane" },
  });
  fireEvent.change(screen.getByLabelText(/Email Address/), {
    target: { value: "jane@example.com" },
  });
  fireEvent.change(screen.getByLabelText(/Phone Number/), {
    target: { value: "416-555-1234" },
  });
  fireEvent.change(screen.getByLabelText(/Your Message/), {
    target: { value: "I need 500 flyers for a launch event." },
  });
}

describe("contact form referral source", () => {
  beforeEach(() => {
    mocks.sendContactEmail.mockClear();
    mocks.sendContactEmail.mockResolvedValue({ error: null, success: true });
    mocks.captureEvent.mockClear();
  });

  it("offers the referral select with an optional placeholder", () => {
    render(<ContactForm />);

    const select = screen.getByLabelText("How did you hear about us?");
    expect(select).toBeInTheDocument();
    const options = Array.from(select.querySelectorAll("option")).map(
      (option) => option.textContent
    );
    expect(options[0]).toBe("Select (optional)…");
    for (const source of REFERRAL_SOURCES) {
      expect(options).toContain(source);
    }
  });

  it("offers the inquiry select with the fixed list of types", () => {
    render(<ContactForm />);

    const select = screen.getByLabelText("Inquiry Type");
    expect(select).toBeInTheDocument();
    const options = Array.from(select.querySelectorAll("option")).map(
      (option) => option.textContent
    );
    for (const type of INQUIRY_TYPES) {
      expect(options).toContain(type);
    }
    expect(options).toContain("Door Hangers");
  });

  it("round-trips the chosen referral source into the email payload and contact_submit event", async () => {
    render(<ContactForm />);

    fillRequiredFields();
    fireEvent.change(screen.getByLabelText("How did you hear about us?"), {
      target: { value: "Google Maps" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send Message" }));

    await waitFor(() =>
      expect(mocks.sendContactEmail).toHaveBeenCalledTimes(1)
    );
    expect(mocks.sendContactEmail.mock.calls[0]?.[0]).toMatchObject({
      firstName: "Jane",
      email: "jane@example.com",
      referralSource: "Google Maps",
    });

    await waitFor(() => expect(mocks.captureEvent).toHaveBeenCalledTimes(1));
    expect(mocks.captureEvent).toHaveBeenCalledWith("contact_submit", {
      referral_source: "Google Maps",
    });
    // No PII rides on the analytics event.
    const eventProps = mocks.captureEvent.mock.calls[0]?.[1] as Record<
      string,
      unknown
    >;
    expect(JSON.stringify(eventProps)).not.toContain("jane@example.com");
    expect(JSON.stringify(eventProps)).not.toContain("Jane");
  });

  it("submits without a referral source (optional) and omits it from the event", async () => {
    render(<ContactForm />);

    fillRequiredFields();
    fireEvent.click(screen.getByRole("button", { name: "Send Message" }));

    await waitFor(() =>
      expect(mocks.sendContactEmail).toHaveBeenCalledTimes(1)
    );
    expect(mocks.sendContactEmail.mock.calls[0]?.[0]).toMatchObject({
      referralSource: "",
    });

    await waitFor(() => expect(mocks.captureEvent).toHaveBeenCalledTimes(1));
    expect(mocks.captureEvent).toHaveBeenCalledWith("contact_submit", {});
  });

  it("validates required fields inline before calling the action", async () => {
    render(<ContactForm />);

    fireEvent.click(screen.getByRole("button", { name: "Send Message" }));

    await waitFor(() =>
      expect(screen.getByText("First name is required")).toBeInTheDocument()
    );
    expect(screen.getByText("Email is required")).toBeInTheDocument();
    expect(screen.getByText("Phone number is required")).toBeInTheDocument();
    expect(screen.getByText("Message is required")).toBeInTheDocument();
    expect(mocks.sendContactEmail).not.toHaveBeenCalled();
  });

  it("rejects an invalid email inline", async () => {
    render(<ContactForm />);

    fillRequiredFields();
    fireEvent.change(screen.getByLabelText(/Email Address/), {
      target: { value: "not-an-email" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send Message" }));

    await waitFor(() =>
      expect(
        screen.getByText("Please enter a valid email address")
      ).toBeInTheDocument()
    );
    expect(mocks.sendContactEmail).not.toHaveBeenCalled();
  });

  it("does not capture contact_submit when sending fails", async () => {
    mocks.sendContactEmail.mockResolvedValue({
      error: "Email failed",
      success: false,
    });
    render(<ContactForm />);

    fillRequiredFields();
    fireEvent.click(screen.getByRole("button", { name: "Send Message" }));

    await waitFor(() =>
      expect(mocks.sendContactEmail).toHaveBeenCalledTimes(1)
    );
    expect(mocks.captureEvent).not.toHaveBeenCalled();
  });
});

describe("contact form schema", () => {
  it("accepts a referral source, an empty one, or none", () => {
    expect(formSchema.safeParse(VALID_FORM_VALUES).success).toBe(true);
    expect(
      formSchema.safeParse({ ...VALID_FORM_VALUES, referralSource: "" }).success
    ).toBe(true);
    const withoutReferral: Record<string, unknown> = { ...VALID_FORM_VALUES };
    withoutReferral.referralSource = undefined;
    expect(formSchema.safeParse(withoutReferral).success).toBe(true);
  });

  it("rejects an oversized referral source", () => {
    expect(
      formSchema.safeParse({
        ...VALID_FORM_VALUES,
        referralSource: "x".repeat(201),
      }).success
    ).toBe(false);
  });

  it("accepts an inquiry type, an empty one, or none", () => {
    expect(formSchema.safeParse(VALID_FORM_VALUES).success).toBe(true);
    expect(
      formSchema.safeParse({ ...VALID_FORM_VALUES, inquiryType: "" }).success
    ).toBe(true);
    const withoutInquiry: Record<string, unknown> = { ...VALID_FORM_VALUES };
    withoutInquiry.inquiryType = undefined;
    expect(formSchema.safeParse(withoutInquiry).success).toBe(true);
  });

  it("accepts Door Hangers as an inquiry type", () => {
    expect(
      formSchema.safeParse({
        ...VALID_FORM_VALUES,
        inquiryType: "Door Hangers",
      }).success
    ).toBe(true);
  });

  it("rejects an inquiry type outside the fixed list", () => {
    expect(
      formSchema.safeParse({
        ...VALID_FORM_VALUES,
        inquiryType: "not-a-real-inquiry-type",
      }).success
    ).toBe(false);
  });

  it("keeps the custom required messages for missing email and message", () => {
    const missing = formSchema.safeParse({
      ...VALID_FORM_VALUES,
      email: undefined,
      message: undefined,
    });
    expect(missing.success).toBe(false);
    if (!missing.success) {
      const byField = new Map(
        missing.error.issues.map((issue) => [
          issue.path.map(String).join("."),
          issue.message,
        ])
      );
      expect(byField.get("email")).toBe("Email is required");
      expect(byField.get("message")).toBe("Message is required");
    }
  });

  it("reports an invalid email with its friendly message", () => {
    const invalid = formSchema.safeParse({
      ...VALID_FORM_VALUES,
      email: "not-an-email",
    });
    expect(invalid.success).toBe(false);
    if (!invalid.success) {
      const issue = invalid.error.issues.find(
        (candidate) => candidate.path[0] === "email"
      );
      expect(issue?.message).toBe("Please enter a valid email address");
    }
  });
});

describe("contact form email template", () => {
  it("includes the referral source in the composed message when provided", () => {
    const html = buildContactFormEmailHtml({
      firstName: "Jane",
      email: "jane@example.com",
      message: "Hello",
      referralSource: "Referral / word of mouth",
    });
    expect(html).toContain("How did they hear about us:");
    expect(html).toContain("Referral / word of mouth");
  });

  it("omits the referral line when no source was given", () => {
    const html = buildContactFormEmailHtml({
      firstName: "Jane",
      email: "jane@example.com",
      message: "Hello",
    });
    expect(html).not.toContain("How did they hear about us:");
  });

  it("escapes visitor-supplied values and notes the copy", () => {
    const html = buildContactFormEmailHtml({
      firstName: "<b>Jane</b>",
      email: "jane@example.com",
      message: "Hello <script>alert(1)</script>",
      sendCopy: true,
    });
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("A copy was sent to jane@example.com.");
  });
});
