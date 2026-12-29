import {
  CONTACT_LIMITS,
  CONTACT_MESSAGES,
  INQUIRY_TYPES,
  PHONE_PATTERN,
  REFERRAL_SOURCES,
} from "@/components/contact-form/types";
import z from "zod";

// Server-only schema: the client form uses the zod-free rules in contact-form/types.
export const formSchema = z.object({
  firstName: z
    .string()
    .min(1, { message: CONTACT_MESSAGES.firstNameRequired })
    .max(CONTACT_LIMITS.firstName, {
      message: CONTACT_MESSAGES.firstNameMax,
    }),
  lastName: z
    .string()
    .max(CONTACT_LIMITS.lastName, { message: CONTACT_MESSAGES.lastNameMax })
    .optional(),
  email: z
    .string({ error: CONTACT_MESSAGES.emailRequired })
    .min(1, { message: CONTACT_MESSAGES.emailRequired })
    .email({ message: CONTACT_MESSAGES.emailInvalid })
    .max(CONTACT_LIMITS.email, { message: CONTACT_MESSAGES.emailMax }),
  phone: z
    .string()
    .max(CONTACT_LIMITS.phone, { message: CONTACT_MESSAGES.phoneMax })
    .min(1, { message: CONTACT_MESSAGES.phoneRequired })
    .regex(PHONE_PATTERN, {
      message: CONTACT_MESSAGES.phoneInvalid,
    }),
  inquiryType: z.enum([...INQUIRY_TYPES, ""] as const).optional(),
  referralSource: z.enum([...REFERRAL_SOURCES, ""] as const).optional(),
  message: z
    .string({ error: CONTACT_MESSAGES.messageRequired })
    .min(1, { message: CONTACT_MESSAGES.messageRequired })
    .max(CONTACT_LIMITS.message, { message: CONTACT_MESSAGES.messageMax }),
  sendCopy: z.boolean().default(false).optional(),
  // Honeypot: bounded value lets bots get a silent success.
  requiredInformation: z
    .string()
    .max(CONTACT_LIMITS.honeypot, { message: CONTACT_MESSAGES.honeypotMax })
    .optional(),
});
