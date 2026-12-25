import { escapeHtml } from "./shared";

/**
 * Contact-form notification email (sent to the shared orders inbox, with an
 * optional copy to the visitor).
 *
 * Plain HTML string with escaped interpolations: the Resend v6 SDK no longer
 * bundles a React renderer and Next.js forbids `react-dom/server` in the
 * server/app graph, so the template is built directly instead of as a React
 * component.
 */

export type ContactFormEmailData = {
  firstName: string;
  lastName?: string;
  email: string;
  message: string;
  phone?: string;
  inquiryType?: string;
  referralSource?: string;
  sendCopy?: boolean;
};

export function buildContactFormEmailHtml(data: ContactFormEmailData): string {
  const name = `${data.firstName}${data.lastName ? ` ${data.lastName}` : ""}`;
  const rows: string[] = [
    `<p><strong>Name:</strong> ${escapeHtml(name)}</p>`,
    `<p><strong>Email:</strong> ${escapeHtml(data.email)}</p>`,
  ];
  if (data.phone) {
    rows.push(`<p><strong>Phone:</strong> ${escapeHtml(data.phone)}</p>`);
  }
  if (data.inquiryType) {
    rows.push(
      `<p><strong>Inquiry Type:</strong> ${escapeHtml(data.inquiryType)}</p>`
    );
  }
  if (data.referralSource) {
    rows.push(
      `<p><strong>How did they hear about us:</strong> ${escapeHtml(data.referralSource)}</p>`
    );
  }
  rows.push(
    "<p><strong>Message:</strong></p>",
    `<p>${escapeHtml(data.message)}</p>`
  );
  if (data.sendCopy) {
    rows.push(`<p><em>A copy was sent to ${escapeHtml(data.email)}.</em></p>`);
  }

  return `<html lang="en">
  <body>
    <h1>New Contact Form Submission — Gemprint.ca</h1>
    <p>A new inquiry has been submitted via the Gemprint.ca contact form:</p>
    ${rows.join("\n    ")}
  </body>
</html>`;
}
