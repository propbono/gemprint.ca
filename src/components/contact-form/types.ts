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

/**
 * Contact form values. Validation lives on the server (`@/lib/contact-schema`)
 * and in the client form's field rules — kept zod-free here so client routes
 * and header prefetches never pull the zod runtime into the browser bundle.
 */
export type ContactFormData = {
  firstName: string;
  lastName?: string;
  email: string;
  phone: string;
  inquiryType?: InquiryType | "";
  referralSource?: ReferralSource | "";
  message: string;
  sendCopy?: boolean;
  requiredInformation?: string;
};
