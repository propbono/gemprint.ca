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

export const PHONE_PATTERN = /^[\d\s+\-().]{7,20}$/;
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const CONTACT_LIMITS = {
  firstName: 100,
  lastName: 100,
  email: 200,
  phone: 40,
  message: 5000,
  honeypot: 500,
} as const;

export const CONTACT_MESSAGES = {
  firstNameRequired: "First name is required",
  firstNameMax: "First name must be under 100 characters",
  lastNameMax: "Last name must be under 100 characters",
  emailRequired: "Email is required",
  emailInvalid: "Please enter a valid email address",
  emailMax: "Email must be under 200 characters",
  phoneRequired: "Phone number is required",
  phoneMax: "Phone number must be under 40 characters",
  phoneInvalid: "Please enter a valid phone number",
  messageRequired: "Message is required",
  messageMax: "Message must be under 5,000 characters",
  honeypotMax: "Invalid submission",
} as const;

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
