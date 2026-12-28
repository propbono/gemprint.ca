import { z } from "zod";

/** Optional answers to "How did you hear about us?". */
export const REFERRAL_SOURCES = [
  "Google search",
  "Google Maps",
  "Referral / word of mouth",
  "Social media",
  "Returning customer",
  "Other",
] as const;

export type ReferralSource = (typeof REFERRAL_SOURCES)[number];

/** Optional answers to "What are you interested in?". */
export const INQUIRY_TYPES = [
  "Business Cards",
  "Flyers",
  "Postcards",
  "Brochures",
  "Real Estate Signs",
  "Election Signs",
  "Banners & Signage",
  "NCR Forms",
  "Door Hangers",
  "Promotional Products",
  "Website Design",
  "Other",
] as const;

export type InquiryType = (typeof INQUIRY_TYPES)[number];

export const formSchema = z.object({
  firstName: z
    .string()
    .min(1, { message: "First name is required" })
    .max(100, { message: "First name must be under 100 characters" }),
  lastName: z
    .string()
    .max(100, { message: "Last name must be under 100 characters" })
    .optional(),
  email: z
    .string({ error: "Email is required" })
    .min(1, { message: "Email is required" })
    .email({ message: "Please enter a valid email address" })
    .max(200, { message: "Email must be under 200 characters" }),
  phone: z
    .string()
    .max(40, { message: "Phone number must be under 40 characters" })
    .min(1, { message: "Phone number is required" })
    .regex(/^[\d\s+\-().]{7,20}$/, {
      message: "Please enter a valid phone number",
    }),
  inquiryType: z.enum([...INQUIRY_TYPES, ""] as const).optional(),
  referralSource: z.enum([...REFERRAL_SOURCES, ""] as const).optional(),
  message: z
    .string({ error: "Message is required" })
    .min(1, { message: "Message is required" })
    .max(5000, { message: "Message must be under 5,000 characters" }),
  sendCopy: z.boolean().default(false).optional(),
  // Honeypot field: accepting a bounded value here lets the server action
  // recognise bot submissions and answer a silent success (no email sent)
  // instead of surfacing a validation error that tells the bot it was caught.
  requiredInformation: z
    .string()
    .max(500, { message: "Invalid submission" })
    .optional(),
});

export type ContactFormData = z.infer<typeof formSchema>;
