"use server";

import { formSchema } from "@/components/contact-form/types";
import { buildContactFormEmailHtml } from "@/lib/emails/templates/contact-form";
import { Resend } from "resend";

/**
 * Lazy Resend client: the v6 SDK throws when constructed without an API key,
 * so it is only built when a submission is actually sent instead of at import
 * time (which would break builds/imports without runtime envs).
 */
let cachedClient: Resend | null = null;
let cachedClientKey: string | null = null;

function getResendClient(apiKey: string): Resend {
  if (cachedClient && cachedClientKey === apiKey) return cachedClient;
  cachedClient = new Resend(apiKey);
  cachedClientKey = apiKey;
  return cachedClient;
}

export const sendContactEmail = async (
  newContactFormData: unknown
): Promise<{ error: string | null; success: boolean }> => {
  const result = formSchema.safeParse(newContactFormData);

  if (!result.success) {
    let errorMessage = "";
    for (const issue of result.error.issues) {
      const field = issue.path.map(String).join(".");
      errorMessage = `${errorMessage + field}: ${issue.message}. `;
    }

    return {
      error: errorMessage,
      success: false,
    };
  }

  const {
    requiredInformation,
    sendCopy,
    email,
    firstName,
    lastName,
    message,
    phone,
    inquiryType,
    referralSource,
  } = result.data;

  // Honeypot: silently ignore bot submissions
  if (requiredInformation && requiredInformation.length > 0) {
    return { error: null, success: true };
  }

  if (!process.env.EMAIL_FROM)
    throw new Error("Missing environment variables: EMAIL_FROM");
  if (!process.env.EMAIL_TO)
    throw new Error("Missing environment variables: EMAIL_TO");

  try {
    const apiKey = (process.env.RESEND_API_KEY ?? "").trim();
    if (!apiKey)
      throw new Error("Missing environment variables: RESEND_API_KEY");

    const { error } = await getResendClient(apiKey).emails.send({
      from: process.env.EMAIL_FROM,
      to: process.env.EMAIL_TO,
      cc: sendCopy ? email : undefined,
      subject: "New Contact Form Submission",
      // Resend v6 has no bundled React renderer: send pre-rendered HTML.
      html: buildContactFormEmailHtml({
        firstName,
        lastName,
        email,
        message,
        phone,
        inquiryType,
        referralSource,
        sendCopy,
      }),
    });
    if (error) return { error: error.message, success: false };

    return { error: null, success: true };
  } catch (error) {
    return {
      error: (error as Error).message,
      success: false,
    };
  }
};
